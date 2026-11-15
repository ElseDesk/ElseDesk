// The gate's HTML. Plain HTML, inline CSS, and (almost) no client-side JavaScript:
// polling is done with <meta http-equiv="refresh">, controls are plain form POSTs.
// That lets us keep a very strict Content-Security-Policy and keeps every page
// trivially auditable.
//
// THE ONE exception: enteringPage carries a 4-line static script (GUAC_STORAGE_FIX_JS)
// that deletes broken Guacamole localStorage keys before entering the desktop — old
// builds left a literal "undefined" there, and Guacamole 1.6.0 white-pages on it at
// startup. Only the server can't do this: localStorage is browser-side. The CSP allows
// exactly this script by its sha256 hash (see http.ts), so no other script can ever
// run. A no-JS browser loses nothing: Guacamole itself needs JS anyway.
//
// Stealth: no product name, no logo, nothing that hints what this is. It should read
// like an ordinary, forgettable login box.

import type { Status } from "@elsedesk/shared";

// Colour hierarchy (dark theme): titles are brightest, labels/values are clearly
// readable, and only genuinely secondary text (help/captions) stays dim.
//   #f0f3f6 title  ·  #e6edf3 body/input  ·  #c9d1d9 label+value  ·  #8b949e help
const STYLE = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
         font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
         -webkit-font-smoothing:antialiased;
         background:#0e1116; color:#e6edf3; }
  .card { width:min(92vw,400px); padding:28px 26px; background:#161b22;
          border:1px solid #232a33; border-radius:14px; }
  h1 { font-size:17px; font-weight:600; margin:0 0 18px; text-align:center; color:#f0f3f6; }
  label { display:block; font-size:13px; color:#c9d1d9; margin:0 0 6px; }
  input[type=password], select { width:100%; padding:13px; font-size:16px; border:1px solid #2d333b;
          border-radius:9px; background:#0e1116; color:#e6edf3; }
  button { width:100%; margin-top:14px; padding:12px; font-size:15px; font-weight:600;
           border:0; border-radius:9px; background:#2f81f7; color:#fff; cursor:pointer;
           font-family:inherit; }
  button:hover { filter:brightness(1.1); }
  button.secondary { background:#21262d; color:#c9d1d9; border:1px solid #30363d; }
  button.danger { background:#3a2226; color:#f0b3b3; border:1px solid #5a2a2a; }
  button.small { margin-top:10px; padding:9px; font-size:13px; }
  button:focus-visible, a:focus-visible,
  input:focus-visible { outline:2px solid #2f81f7; outline-offset:2px; }
  .err { color:#f85149; font-size:13px; margin:12px 0 0; text-align:center; }
  .alert { border:1px solid #5a2a2a; background:#3a2226; color:#f0b3b3; border-radius:10px;
           padding:12px 16px; font-size:14px; text-align:center; }
  .muted { color:#8b949e; font-size:13px; }
  .help { color:#8b949e; font-size:12px; line-height:1.5; margin:6px 0 0; }
  .rows { display:flex; flex-direction:column; gap:10px; }
  a { color:#2f81f7; text-decoration:none; }
  a:hover { text-decoration:underline; }
  hr { border:0; border-top:1px solid #21262d; margin:20px 0; }
  .spinner { width:100vw; display:flex; flex-direction:column; align-items:center; gap:14px; }
  .dots { font-size:26px; letter-spacing:4px; color:#8b949e; }

  /* panel: dashboard — a header, one status bar, then the actions in columns.
     Two columns on desktop (the MVP's main case), one column on a phone. Holds no
     client-side state, so it is safe to auto-refresh later (nothing to reset). */
  .panel { width:min(94vw,720px); display:flex; flex-direction:column; gap:16px; }
  .phead { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
  .phead h1 { margin:0; text-align:left; }
  .backwrap { display:flex; flex-direction:column; align-items:flex-end; gap:1px; flex:none; text-align:right; }
  .backwrap a { font-size:14px; font-weight:600; }
  .backwrap em { color:#8b949e; font-size:11px; font-style:normal; }

  /* panel: status bar — one horizontal strip, Refresh pushed to the right */
  .statusbar { display:flex; align-items:center; gap:12px 22px; flex-wrap:wrap;
               border:1px solid #232a33; border-radius:10px; padding:12px 16px; }
  .sb-badge { display:flex; align-items:center; gap:8px; color:#f0f3f6; font-weight:600; font-size:15px; }
  .dot { width:9px; height:9px; border-radius:50%; background:#8b949e; flex:none; }
  .dot.ok { background:#3fb950; box-shadow:0 0 0 3px rgba(63,185,80,.18); }
  .dot.warn { background:#d29922; box-shadow:0 0 0 3px rgba(210,153,34,.18); }
  .dot.bad { background:#f85149; box-shadow:0 0 0 3px rgba(248,81,73,.18); }
  .sb-div { width:1px; align-self:stretch; background:#21262d; margin:-2px 0; }
  .sb-fact { display:flex; align-items:baseline; gap:7px; font-size:13px; }
  .sb-fact span { color:#8b949e; font-size:11px; text-transform:uppercase; letter-spacing:.04em; }
  .sb-fact b { color:#c9d1d9; font-weight:600; font-variant-numeric:tabular-nums; }
  .sb-refresh { margin-left:auto; display:flex; flex-direction:column; align-items:flex-end; gap:1px; }
  .sb-refresh a { font-size:13px; }
  .sb-refresh em { color:#8b949e; font-size:11px; font-style:normal; }

  /* panel: action groups */
  .cols2 { display:grid; grid-template-columns:1fr; gap:14px; }
  .stack { display:grid; gap:14px; align-content:start; }
  .gcard { background:#161b22; border:1px solid #232a33; border-radius:14px; padding:16px 15px; }
  .gcard h2 { color:#c9d1d9; font-size:12px; font-weight:600; text-transform:uppercase;
              letter-spacing:.05em; margin:0 0 10px; }
  .vlist { display:grid; gap:12px; }
  .act { margin:0; }
  .act button { margin-top:0; }
  @media (min-width:600px) { .cols2 { grid-template-columns:1fr 1fr; } }
`;

/** The page skeleton. Escaping rule for this whole file: every runtime value goes
 *  through escapeHtml() at its interpolation site; the only bare ${} allowed are
 *  compile-time literals from this file (STYLE, badge labels, the healer script). */
function shell(title: string, body: string, headExtra = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${headExtra}
<style>${STYLE}</style>
</head>
<body>${body}</body>
</html>`;
}

/** The login box. `base` is the gate's base path ("" at the root, or the chosen "/<word>").
 *  `error` is a short, generic message (or empty). `panel` keeps the "?panel=1" flag on
 *  the form so a login that started from the panel lands back there (it survives a
 *  wrong-password retry). The flag is a boolean we map to the fixed panel path
 *  server-side — never a redirect target — so there is no open redirect. */
export function loginPage(base: string, error = "", panel = false): string {
  const err = error ? `<p class="err">${escapeHtml(error)}</p>` : "";
  const action = panel ? `${base}/login?panel=1` : `${base}/login`;
  return shell(
    "Sign in",
    `<form class="card" method="post" action="${action}" autocomplete="off">
      <h1>Sign in</h1>
      <label for="p">Password</label>
      <input id="p" name="password" type="password" autocomplete="current-password" autofocus>
      <button type="submit">Continue</button>
      ${err}
    </form>`,
  );
}

/** The "unlocking…" screen. Reloads itself until the desktop is running; the server
 *  redirects to the desktop when it is. Failures no longer render here: the server
 *  redirects to the panel instead (the panel shows the error + the recovery buttons),
 *  so this page is only ever the "still working" spinner. */
export function unlockingPage(base: string): string {
  return shell(
    "Please wait",
    `<div class="spinner">
      <div class="dots">• • •</div>
      <p class="muted">Opening your desktop…</p>
    </div>`,
    `<meta http-equiv="refresh" content="1.5; url=${base}/unlocking">`,
  );
}

/** Cleans Guacamole's localStorage before entering the desktop. Two jobs:
 *  1. Drop stored auth (GUAC_AUTH*) unconditionally. A stale token — left by a reboot,
 *     an upgrade, or the old token-handoff era — confuses the app into dead ends
 *     ("you are not logged in"). Dropping it costs nothing: Caddy vouches for the
 *     visitor on every request, so the app re-authenticates invisibly at any moment.
 *  2. Drop any GUAC_* key that is not valid JSON. Old builds left a literal
 *     "undefined" behind, which crashes the 1.6.0 app at boot — a white page.
 *  MUST stay byte-identical across responses: the CSP allows it by hash. */
export const GUAC_STORAGE_FIX_JS = `for (var i = localStorage.length - 1; i >= 0; i--) {
  var k = localStorage.key(i);
  if (!k || k.indexOf("GUAC_") !== 0) continue;
  if (k === "GUAC_AUTH" || k === "GUAC_AUTH_TOKEN") { localStorage.removeItem(k); continue; }
  try { JSON.parse(localStorage.getItem(k)); } catch (e) { localStorage.removeItem(k); }
}`;

/** The instant hop into the desktop (Guacamole only): heal localStorage (see above),
 *  then <meta refresh> into the app. Serving this tiny page instead of a 302 is what
 *  lets the fix run on EVERY way into the desktop (login, reload, back-to-desktop). */
export function enteringPage(desktopUrl: string): string {
  return shell(
    "Please wait",
    `<div class="spinner">
      <div class="dots">• • •</div>
      <p class="muted"><a href="${escapeHtml(desktopUrl)}">Opening your desktop…</a></p>
    </div>
    <script>${GUAC_STORAGE_FIX_JS}</script>`,
    `<meta http-equiv="refresh" content="0; url=${escapeHtml(desktopUrl)}">`,
  );
}

function bytesHuman(n: number | null): string {
  if (n === null) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

function uptimeHuman(seconds: number): string {
  if (seconds <= 0) return "—";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function imageAgeDays(builtAt: number | null): number | null {
  if (typeof builtAt !== "number" || !Number.isFinite(builtAt)) return null;
  return Math.floor((Date.now() - builtAt) / 86400000);
}

/** A gentle "consider updating" line when the image is old. Local only — no phone-home,
 *  so it can't know if a new version exists; it just flags staleness. */
function updateHint(builtAt: number | null): string {
  const days = imageAgeDays(builtAt);
  if (days === null || days < 30) return "";
  return `<p class="muted" style="text-align:center;font-size:13px">Software is ${days} days old — consider updating (re-run the installer). See the guide.</p>`;
}

/** The coloured state badge for the status summary. */
function stateBadge(state: Status["state"]): { cls: string; label: string } {
  switch (state) {
    case "running":
      return { cls: "ok", label: "Running" };
    case "unlocking":
      return { cls: "warn", label: "Starting…" };
    case "error":
      return { cls: "bad", label: "Something went wrong" };
    default:
      return { cls: "", label: "Locked" };
  }
}

/** The control panel. A dashboard: a header with Back-to-desktop, one horizontal status
 *  bar (a snapshot at load + a manual Refresh), then the actions in two columns on
 *  desktop (one on a phone) — Leave, Desktop, Account. Controls are plain POST forms
 *  (no JS). `notice` is an optional one-line message (e.g. after Restart). `alert` is a
 *  red, can't-miss message for a security failure (a lock that did not lock, ops not
 *  responding). `autoRefresh` reloads the page every 4 s — used while something is in
 *  flight (restarting, unlocking) so the outcome shows up without the user doing
 *  anything; alert pages stay static so they can be read calmly. The page holds no
 *  client-side state, so refreshing loses nothing. `base` is the gate's base path. */
export function panelPage(
  base: string,
  status: Status,
  notice = "",
  alert = "",
  autoRefresh = false,
): string {
  const note = notice
    ? `<p class="muted" style="text-align:center;color:#c9d1d9">${escapeHtml(notice)}</p>`
    : "";
  const warn = alert ? `<div class="alert">${escapeHtml(alert)}</div>` : "";
  const badge = stateBadge(status.state);
  const disk = `${bytesHuman(status.diskFreeBytes)} / ${bytesHuman(status.diskTotalBytes)}`;
  return shell(
    "Control panel",
    `<div class="panel">
      <div class="phead">
        <h1>Control panel</h1>
        <span class="backwrap"><a href="${base}/unlocking">← Back to desktop</a><em>Return to your running desktop.</em></span>
      </div>
      ${warn}
      <div class="statusbar">
        <span class="sb-badge"><span class="dot ${badge.cls}"></span>${badge.label}</span>
        <span class="sb-div"></span>
        <span class="sb-fact"><span>Host disk free</span><b>${disk}</b></span>
        <span class="sb-fact"><span>Uptime</span><b>${uptimeHuman(status.uptimeSeconds)}</b></span>
        <span class="sb-refresh"><a href="${base}/panel">↻ Refresh</a><em>${autoRefresh ? "Auto-updating…" : "Snapshot at load"}</em></span>
      </div>
      ${updateHint(status.imageBuiltAt)}
      ${note}

      <div class="cols2">
        <section class="gcard">
          <h2>Leave</h2>
          <div class="vlist">
            <form class="act" method="post" action="${base}/panel/lock"><button type="submit">Lock</button>
              <p class="help">Closes the desktop and locks your files. You'll need your password to open it
                again. Use when you're done, or if your device might be taken.</p></form>
            <form class="act" method="post" action="${base}/panel/lock-now"><button class="danger small" type="submit">Lock immediately</button>
              <p class="help">Locks right away, without waiting for open apps to close cleanly. Use only if you
                must secure this second — you may lose unsaved work.</p></form>
            <form class="act" method="post" action="${base}/logout"><button class="secondary" type="submit">Sign out</button>
              <p class="help">Ends your session but leaves the desktop and its apps running. Sign back in with
                your password to pick up right where you left off.</p></form>
          </div>
        </section>

        <div class="stack">
          <section class="gcard">
            <h2>Desktop</h2>
            <div class="vlist">
              <form class="act" method="post" action="${base}/panel/reboot"><button class="secondary" type="submit">Restart desktop</button>
                <p class="help">Restarts the desktop if it's misbehaving. Your files are kept; open apps will close.</p></form>
              <form class="act" method="post" action="${base}/panel/restart-all"><button class="secondary small" type="submit">Restart everything</button>
                <p class="help">The "turn it off and on again" — restarts the desktop and the streaming
                  service. Use if the screen is stuck or blank and Restart desktop didn't help. Your files
                  stay safe; you'll sign in again.</p></form>
            </div>
          </section>

          <section class="gcard">
            <h2>Account</h2>
            <div class="vlist">
              <form class="act" method="get" action="${base}/panel/password"><button class="secondary" type="submit">Change password</button>
                <p class="help">Change your access password, or your duress password.</p></form>
            </div>
          </section>
        </div>
      </div>
    </div>`,
    autoRefresh ? `<meta http-equiv="refresh" content="4; url=${base}/panel">` : "",
  );
}

/** The change-password page (no auto-refresh, so typing is not interrupted). `base` is
 *  the gate's base path. */
export function passwordPage(base: string, error = "", done = false): string {
  const err = error ? `<p class="err">${escapeHtml(error)}</p>` : "";
  const doneMsg = done ? `<p class="muted" style="text-align:center">Password changed.</p>` : "";
  return shell(
    "Change password",
    `<form class="card" method="post" action="${base}/panel/password" autocomplete="off">
      <h1>Change password</h1>
      <div class="rows">
        <div>
          <label for="which">Which password</label>
          <select id="which" name="slot">
            <option value="access">Access password</option>
            <option value="duress">Duress password</option>
          </select>
        </div>
        <div>
          <label for="cur">Current access password</label>
          <input id="cur" name="current" type="password" autocomplete="current-password">
          <p class="help">Always your access password — even when changing the duress one.</p>
        </div>
        <div>
          <label for="next">New password</label>
          <input id="next" name="next" type="password" autocomplete="new-password">
        </div>
        <div>
          <label for="confirm">Confirm new password</label>
          <input id="confirm" name="confirm" type="password" autocomplete="new-password">
        </div>
      </div>
      <button type="submit">Save</button>
      ${doneMsg}${err}
      <hr>
      <a href="${base}/panel">← Back</a>
    </form>`,
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;"); // also escape ' so single-quoted attributes are safe too
}
