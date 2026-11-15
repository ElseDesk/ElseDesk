// The gate's HTTP server + routes. It can only DROP commands in the mailbox and READ
// status/results; it never touches Docker or the crypto. All power lives in ops.

import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse, Server } from "node:http";
import {
  classify,
  loadCredentials,
  dropCommand,
  readStatus,
  readResult,
  deleteResult,
  mailboxPaths,
  type MailboxPaths,
  type Match,
  type Result,
  type Status,
} from "@elsedesk/shared";
import type { GateConfig } from "./config.js";
import { RateLimiter } from "./ratelimit.js";
import {
  SessionStore,
  setSessionCookie,
  clearSessionCookie,
  sessionCookieName,
} from "./session.js";
import {
  readBody,
  parseForm,
  parseCookies,
  isHttps,
  clientIp,
  header,
  sendHtml,
  sendJson,
  sendStatus,
  sendDecoy,
  redirect,
} from "./http.js";
import { loginPage, unlockingPage, enteringPage, panelPage, passwordPage } from "./pages.js";

export function startServer(config: GateConfig): Server {
  const mailbox = mailboxPaths(config.mailboxDir);
  const limiter = new RateLimiter();
  const sessions = new SessionStore(); // the single active session, in memory

  const server = createServer((req, res) => {
    handle(req, res, config, mailbox, limiter, sessions).catch((err: unknown) => {
      console.error("gate: request error:", err instanceof Error ? err.message : err);
      // A 500 on an unhandled error would itself be a tell in decoy mode; keep it boring.
      if (!res.headersSent) {
        if (config.decoy) sendDecoy(res);
        else sendStatus(res, 500, "error");
      }
    });
  });
  server.listen(config.port, () => {
    const mode = config.decoy ? `decoy, entrance ${config.base}` : "no decoy";
    console.log(`gate: listening on :${config.port} (streamer=${config.streamer}; ${mode})`);
  });
  return server;
}

/** True if the request carries the current session cookie. */
function hasSession(req: IncomingMessage, sessions: SessionStore): boolean {
  const token = parseCookies(header(req, "cookie")).get(sessionCookieName);
  return sessions.verify(token);
}

/** End the session: clear the in-memory token AND the browser cookie. Used by Sign out
 *  (desktop keeps running) and by Lock / Lock now (which also tear the desktop down). */
function endSession(req: IncomingMessage, res: ServerResponse, sessions: SessionStore): void {
  sessions.clear();
  clearSessionCookie(res, isHttps(req));
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  config: GateConfig,
  mailbox: MailboxPaths,
  limiter: RateLimiter,
  sessions: SessionStore,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://gate");
  const path = url.pathname;
  const method = req.method ?? "GET";
  // Every gate path hangs off the base: "" (no decoy — pages at the root, /login …) or
  // "/<word>" (decoy). Caddy routes exactly these paths (+ the rewritten auth subrequest)
  // here; everything else it sends through forward-auth, which lands on handleAuth below.
  const base = config.base;

  // Health check for compose (no auth). Under the base on purpose: in decoy mode a bare
  // /health is just an unknown path -> the decoy, so it is not a public fingerprint.
  if (path === `${base}/health`) return sendStatus(res, 200, "ok");

  // Caddy forward_auth: the ONLY gate for the streamer. 204 allows; otherwise a redirect
  // (normal) or the boring decoy (decoy mode), which Caddy relays to the browser as-is.
  if (path === `${base}/auth`) return handleAuth(req, res, config, mailbox, sessions);

  // Decoy mode only: the bare entrance /<word> (and /<word>/) -> its own login, so typing
  // just the word still works. This is the one redirect decoy mode allows; every other
  // unknown path gets the blank decoy. In no-decoy mode base is "" and / is the desktop, so
  // this must not fire (the guard skips it).
  if (config.decoy && (path === base || path === `${base}/`) && method === "GET")
    return redirect(res, `${base}/login`);

  if (path === `${base}/login` && method === "GET")
    return sendHtml(res, 200, loginPage(base, "", wantsPanel(url)));
  if (path === `${base}/login` && method === "POST")
    return handleLogin(req, res, config, mailbox, limiter, sessions);

  // Sign out (keep the desktop running). POST-only so a cross-site GET can't log you out.
  if (path === `${base}/logout` && method === "POST") {
    endSession(req, res, sessions);
    return redirect(res, `${base}/login`);
  }

  if (path === `${base}/unlocking` && method === "GET")
    return handleUnlocking(req, res, config, mailbox, sessions);

  if (path === `${base}/status` && method === "GET")
    return handleStatus(req, res, config, mailbox, sessions);

  // Everything under the panel needs a session. Carry a "?panel=1" flag to the login page
  // so that after signing in the user comes back here, not to the desktop.
  if (path === `${base}/panel` || path.startsWith(`${base}/panel/`)) {
    if (!hasSession(req, sessions)) return redirect(res, `${base}/login?panel=1`);
    return handlePanel(req, res, config, mailbox, sessions, path, method);
  }

  // Anything else. Decoy mode: the boring 404 (no product hint, no security headers).
  // Normal mode: today's plain 404. In normal operation Caddy only routes base paths +
  // the auth subrequest to the gate, so this is reached directly only by odd input / tests.
  return config.decoy ? sendDecoy(res) : sendStatus(res, 404, "not found");
}

/** Ops heartbeats status every 5 s in every state (see ops/src/index.ts). Older than
 *  this = ops is not running or is stuck — the UI must say so instead of presenting
 *  stale data as truth. */
const OPS_STALE_MS = 15_000;

/** Is ops alive? Pass the RAW readStatus result (null = ops never wrote one). */
function opsResponding(status: Status | null): boolean {
  return status !== null && Date.now() - status.updatedAt < OPS_STALE_MS;
}

/** The "?panel=1" flag: a login that began at the panel wants to land back on the panel
 *  after sign-in, not on the desktop. It is a plain boolean — we map it to the fixed
 *  panel path, never treat it as a redirect target — so it adds no open-redirect risk. */
function wantsPanel(url: URL): boolean {
  return url.searchParams.get("panel") === "1";
}

async function handleAuth(
  req: IncomingMessage,
  res: ServerResponse,
  config: GateConfig,
  mailbox: MailboxPaths,
  sessions: SessionStore,
): Promise<void> {
  const base = config.base;
  // No session = a stranger, or a signed-out user. This is the forward-auth denial that
  // Caddy relays to the browser for /, and any other unknown path. Decoy mode: the boring
  // 404 (no Location, no product headers). Normal mode: today's redirect to the login.
  if (!hasSession(req, sessions)) {
    return config.decoy ? sendDecoy(res) : redirect(res, `${base}/login`);
  }
  const status = await readStatus(mailbox);
  // A login we asked for that ops has not stamped yet (status.lastLogin !== our id): the
  // desktop reachable right now is the OLD one, about to be torn down — do NOT let the
  // streamer connect into it. Send the browser to the interstitial to wait. Same gate the
  // interstitial applies; see handleUnlocking.
  const pending = sessions.pendingLogin();
  if (pending !== null && status?.lastLogin !== pending) return redirect(res, `${base}/unlocking`);
  if (status?.state === "running") {
    sessions.confirmLogin(); // our desktop is up — stop gating, let it connect
    return sendStatus(res, 204);
  }
  // Session is valid but the desktop is not up (locked after reboot, or still opening).
  if (status?.state === "unlocking") return redirect(res, `${base}/unlocking`);
  // Logged in but the desktop ended in error → the panel shows what failed and the
  // recovery buttons, instead of dumping a valid session back at the login page.
  if (status?.state === "error") return redirect(res, `${base}/panel`);
  // "locked"/none: a valid session that outlived a reboot → send them to their login to
  // unlock again (never the decoy — that would strand a logged-in user on a blank page;
  // the Location reveals the base only to someone who already holds a session).
  return redirect(res, `${base}/login`);
}

async function handleLogin(
  req: IncomingMessage,
  res: ServerResponse,
  config: GateConfig,
  mailbox: MailboxPaths,
  limiter: RateLimiter,
  sessions: SessionStore,
): Promise<void> {
  const ip = clientIp(req);
  const base = config.base;
  // Keep the "?panel=1" flag through the POST so every re-render (rate-limit, wrong
  // password) and the final redirect all respect "come back to the panel".
  const panel = wantsPanel(new URL(req.url ?? "/", "http://gate"));
  // Spend a token up front (before the slow password hash) so a burst of concurrent
  // requests can't all slip past the limit — see ratelimit.ts.
  const decision = limiter.tryConsume(ip);
  if (!decision.allowed) {
    return sendHtml(
      res,
      429,
      loginPage(base, `Too many tries. Wait ${decision.retryAfter}s.`, panel),
    );
  }

  // An unreadable or oversized body becomes an empty form → the generic "Wrong
  // password" below. Nothing about the failure reaches the visitor.
  const body = await readBody(req).catch(() => "");
  const password = parseForm(body).get("password") ?? "";

  let match: Match;
  try {
    const creds = await loadCredentials(config.credsFile);
    match = await classify(password, creds);
  } catch (err) {
    console.error("gate: cannot read credentials:", (err as Error).message);
    // Fail closed with a generic message; never hint at setup state.
    return sendHtml(res, 401, loginPage(base, "Wrong password", panel));
  }

  if (match === "none") {
    limiter.penalize(ip); // token already spent by tryConsume; count the failure
    return sendHtml(res, 401, loginPage(base, "Wrong password", panel));
  }

  // A valid password (access OR duress): identical UX from here on. We forward the typed
  // password to ops, which re-derives access-vs-duress itself and decides mount vs wipe.
  limiter.succeed(ip);
  // Remember THIS login's command id as the session's pending login. The interstitial and
  // the streamer auth wait until ops stamps status.lastLogin with it — so they never route
  // to a stale desktop: a locked box that has not flipped to "unlocking" yet, or the
  // previous desktop still reading "running" for ~1 s after a duress login.
  const id = await dropCommand(mailbox, { type: "login", password });
  setSessionCookie(res, sessions.issue(id), isHttps(req)); // one active session — supersedes any prior
  // A login started from the panel goes back to the panel. The unlock still runs in the
  // background (we dropped the command above); the panel shows its progress and outcome.
  if (panel) return redirect(res, `${base}/panel`);
  return redirect(res, `${base}/unlocking`);
}

async function handleUnlocking(
  req: IncomingMessage,
  res: ServerResponse,
  config: GateConfig,
  mailbox: MailboxPaths,
  sessions: SessionStore,
): Promise<void> {
  const base = config.base;
  if (!hasSession(req, sessions)) return redirect(res, `${base}/login`);
  const status = await readStatus(mailbox);
  // A login we asked for that ops has not stamped yet (status.lastLogin !== our id): keep
  // spinning, WHATEVER the raw state says. This one wait covers both a locked first login
  // (status still "locked" for the ~1 s before ops picks up the command) AND a duress or
  // re-login while already unlocked (the previous desktop still reads "running" until the
  // teardown). Without it the gate routes the browser into a desktop that is either not
  // built yet or being destroyed. Ops dead → panel (handled just below).
  const pending = sessions.pendingLogin();
  if (pending !== null && status?.lastLogin !== pending) {
    if (!opsResponding(status)) return redirect(res, `${base}/panel`);
    return sendHtml(res, 200, unlockingPage(base));
  }
  // From here: no login pending (steady state), or ops confirmed THIS login's desktop.
  if (status?.state === "running") {
    sessions.confirmLogin(); // our desktop is up — stop gating on this login
    // Guacamole: enter through a tiny page, not a 302 — it heals localStorage first
    // (broken GUAC_* keys white-page Guacamole 1.6.0). No login handoff is needed:
    // Caddy vouches for the visitor with the Remote-User header on every proxied
    // request, and our Guacamole extension trusts exactly that (streamers/guacamole/web/ext/).
    if (config.streamer === "guacamole") return sendHtml(res, 200, enteringPage("/"));
    return redirect(res, "/"); // Selkies: straight in
  }
  // Ops dead/stuck (heartbeat stale), or the unlock ended in error → send to the panel,
  // which shows the failure and the recovery buttons. Endless spinning would hide it, and
  // the old dead-end "Something went wrong" screen left no way through. Checked AFTER
  // "running": the desktop can outlive ops and still serve fine.
  if (!opsResponding(status) || status?.state === "error") return redirect(res, `${base}/panel`);
  if (status?.state === "unlocking") return sendHtml(res, 200, unlockingPage(base));
  // "locked" with no pending login: the session outlived a reboot → sign in again.
  return redirect(res, `${base}/login`);
}

async function handleStatus(
  req: IncomingMessage,
  res: ServerResponse,
  config: GateConfig,
  mailbox: MailboxPaths,
  sessions: SessionStore,
): Promise<void> {
  if (!hasSession(req, sessions)) return sendStatus(res, 401);
  // No status file yet (ops has not written one) → a complete, typed "locked" Status,
  // same as the panel shows — this endpoint always answers in one shape.
  const status: Status = (await readStatus(mailbox)) ?? fallbackStatus(config);
  return sendJson(res, 200, status);
}

async function handlePanel(
  req: IncomingMessage,
  res: ServerResponse,
  config: GateConfig,
  mailbox: MailboxPaths,
  sessions: SessionStore,
  path: string,
  method: string,
): Promise<void> {
  const base = config.base;
  if (path === `${base}/panel` && method === "GET") {
    const raw = await readStatus(mailbox);
    const status = raw ?? fallbackStatus(config);
    const done = new URL(req.url ?? "/", "http://gate").searchParams.get("done");
    const notices: Record<string, string> = {
      reboot: "Restarting the desktop…",
    };
    const notice = notices[done ?? ""] ?? "";
    // Two red banners the user must never miss: ops' heartbeat went stale (buttons
    // won't do anything), or the last command ended in "error" (status carries that
    // until the next success). See architecture.md §2.
    const alert = !opsResponding(raw)
      ? "The control service is not responding — the buttons will not work right now. If this does not clear in a minute, power the server off (a powered-off box is locked). The guide shows how to read the logs."
      : status.state === "error"
        ? "The last action did not work. Try “Restart desktop”, or “Restart everything”. If it keeps failing, read the server logs — see the guide."
        : "";
    // Auto-refresh while something is in flight, so the outcome shows up by itself.
    const autoRefresh = alert === "" && (status.state === "unlocking" || notice !== "");
    return sendHtml(res, 200, panelPage(base, status, notice, alert, autoRefresh));
  }

  if (path === `${base}/panel/password` && method === "GET")
    return sendHtml(res, 200, passwordPage(base));

  if (path === `${base}/panel/password` && method === "POST")
    return handleChangePassword(req, res, config, mailbox);

  // Restart desktop: the desktop bounces (docker restart, same container — keeps your
  // files) but the session stays — back to the panel with a notice.
  if (method === "POST" && path === `${base}/panel/reboot`) {
    await dropCommand(mailbox, { type: "reboot" });
    return redirect(res, `${base}/panel?done=reboot`);
  }

  // Restart everything: the recovery hammer. Locks + bounces the streamer, ends locked —
  // so, like Lock, we WAIT for ops' answer and only then end the session and send the
  // user to sign in again (a fresh desktop + mount + streamer come up on that login).
  if (method === "POST" && path === `${base}/panel/restart-all`) {
    const id = await dropCommand(mailbox, { type: "restart-all" });
    const result = await waitForResult(mailbox, id, 30_000); // lock + a streamer bounce
    if (result?.ok) {
      endSession(req, res, sessions);
      return redirect(res, `${base}/login`);
    }
    const raw = await readStatus(mailbox);
    const status = raw ?? fallbackStatus(config);
    if (!result) {
      console.error("gate: no restart-all result after 30 s");
      if (!opsResponding(raw)) {
        return sendHtml(
          res,
          200,
          panelPage(
            base,
            status,
            "",
            "The control service is not responding. If it does not clear in a minute, power the server off and on again.",
          ),
        );
      }
      return sendHtml(
        res,
        200,
        panelPage(base, status, "Still restarting — press ↻ Refresh in a moment."),
      );
    }
    return sendHtml(
      res,
      200,
      panelPage(
        base,
        status,
        "",
        "Could not restart everything. Your files may still be unlocked — try Lock, or power the server off and on again.",
      ),
    );
  }

  // Lock / Lock now: secure the box, WAIT for ops' answer, and only then end the
  // session. "lock" is graceful (apps get to close); "lock-now" is an immediate hard
  // stop. A lock that fails must be loud — never sign the user out on an unlocked box:
  // the session stays, so the panel can offer the next step.
  if (method === "POST" && (path === `${base}/panel/lock` || path === `${base}/panel/lock-now`)) {
    const type = path === `${base}/panel/lock` ? "lock" : "lock-now";
    const id = await dropCommand(mailbox, { type });
    // Worst case ≈ 15 s: the 10 s graceful stop + ops' hard-pass escalation.
    const result = await waitForResult(mailbox, id, 20_000);
    if (result?.ok) {
      endSession(req, res, sessions);
      return redirect(res, `${base}/login`);
    }
    const raw = await readStatus(mailbox);
    const status = raw ?? fallbackStatus(config);
    if (!result) {
      // No answer yet. Never claim "locked" without proof — and say WHICH silence
      // this is: a busy queue (a restart can hold it ~100 s) or a dead ops.
      console.error(`gate: no ${type} result after 20 s`);
      if (!opsResponding(raw)) {
        return sendHtml(
          res,
          200,
          panelPage(
            base,
            status,
            "",
            "The control service is not responding, so the lock cannot run. Power the server off — a powered-off box is locked.",
          ),
        );
      }
      return sendHtml(
        res,
        200,
        panelPage(
          base,
          status,
          "Still locking — another command may be finishing first. Press ↻ Refresh in a moment to see the result.",
        ),
      );
    }
    const alert =
      type === "lock"
        ? "Could not lock. Your files are still unlocked. Try “Lock immediately”."
        : "Could not lock. Your files are still unlocked. To secure the machine right now, power the server off.";
    return sendHtml(res, 200, panelPage(base, status, "", alert));
  }

  return sendStatus(res, 404, "not found");
}

async function handleChangePassword(
  req: IncomingMessage,
  res: ServerResponse,
  config: GateConfig,
  mailbox: MailboxPaths,
): Promise<void> {
  const base = config.base;
  // Unreadable/oversized body → empty form → fails the length check below.
  const form = parseForm(await readBody(req).catch(() => ""));
  const slotRaw = form.get("slot");
  const current = form.get("current") ?? "";
  const next = form.get("next") ?? "";
  const confirm = form.get("confirm") ?? "";
  const slot = slotRaw === "duress" ? "duress" : "access";

  if (next.length < 8)
    return sendHtml(res, 400, passwordPage(base, "New password too short (min 8)."));
  if (next !== confirm)
    return sendHtml(res, 400, passwordPage(base, "The new passwords do not match."));

  const id = await dropCommand(mailbox, { type: "change-password", slot, current, next });
  const result = await waitForResult(mailbox, id, 12_000);
  if (!result) return sendHtml(res, 504, passwordPage(base, "Timed out. Try again."));
  if (!result.ok) {
    const msg =
      result.error === "wrong-password"
        ? "Current password is wrong."
        : "Could not change the password.";
    return sendHtml(res, 400, passwordPage(base, msg));
  }
  return sendHtml(res, 200, passwordPage(base, "", true));
}

/** Poll for a command result up to `timeoutMs`. Deletes the result file once read, so
 *  consumed results do not pile up in the mailbox. */
async function waitForResult(
  mailbox: MailboxPaths,
  id: string,
  timeoutMs: number,
): Promise<Result | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await readResult(mailbox, id);
    if (result) {
      await deleteResult(mailbox, id);
      return result;
    }
    await sleep(250);
  }
  return null;
}

function fallbackStatus(config: GateConfig): Status {
  return {
    state: "locked",
    updatedAt: Date.now(),
    bootId: "unknown",
    lastLogin: null,
    diskFreeBytes: null,
    diskTotalBytes: null,
    uptimeSeconds: 0,
    imageBuiltAt: null,
    streamer: config.streamer,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
