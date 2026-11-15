// The setup flow: collect the two passwords (interactively, hidden), then write config.
//
// It does NOT touch Docker or the host. It writes:
//   - <repo>/.env        the config docker compose reads (no plaintext passwords in it)
//   - <state>/creds.json the two password HASHES (this is what login checks against)
// The bootstrap script does the Docker/host parts and then brings the stack up.
//
// Idempotent: a re-run keeps existing secrets (session key, streamer creds) and data.

import { randomBytes } from "node:crypto";
import {
  makeCredentials,
  saveCredentials,
  loadCredentials,
  classify,
  validateWord,
  isDecoy,
  suggestPrefix,
} from "@elsedesk/shared";
import { Prompter } from "./prompt.js";
import { readEnv, writeEnv, type Env } from "./env.js";

type Streamer = "guacamole" | "selkies";
type Mode = "domain" | "sslip" | "selfsigned" | "local";

interface SetupInputs {
  repoDir: string;
  stateDir: string;
  /** This stack's name (default "elsedesk"). Every project/network/volume/container name
   *  derives from it, so a second stack (the e2e tests) runs beside the first. See
   *  docker-compose.yml (ELSEDESK_STACK) and architecture.md. */
  stack: string;
  /** Which env file (relative to repoDir) to write. Default ".env"; a non-default stack
   *  writes its own (e.g. ".env.elsedesk-test") so the two never clobber each other. */
  envFile: string;
  streamer: Streamer;
  mode: Mode;
  dataHostDir: string;
  domain: string | null;
  /** An explicitly provided PUBLIC_IP — a deliberate choice, used without prompting. */
  ip: string | null;
  /** IP auto-detected by bootstrap. Shown only as a HINT (it may be a private/NAT address
   *  on cloud hosts); NEVER a press-Enter default. Distinct from `ip`. */
  detectedIp: string | null;
  /** LOCAL=1 was passed — local mode was ASKED for, not a fallback. */
  explicitLocal: boolean;
  selfSigned: boolean;
  acmeEmail: string | null;
  httpPort: string;
  httpsPort: string;
  memBytes: string; // host-freeze cap; "0" = none. Bootstrap computes this.
}

const MIN_PASSWORD = 8;

function computeMode(i: {
  explicitLocal: boolean;
  domain: string | null;
  selfSigned: boolean;
  ip: string | null;
}): Mode {
  if (i.explicitLocal) return "local";
  if (i.domain) return "domain";
  if (i.selfSigned && i.ip) return "selfsigned";
  return i.ip ? "sslip" : "local";
}

function inputsFromEnv(): SetupInputs {
  const e = process.env;
  const streamer: Streamer = e["STREAMER"] === "selkies" ? "selkies" : "guacamole";
  const domain = e["DOMAIN"] || null;
  const ip = e["PUBLIC_IP"] || null;
  const detectedIp = e["DETECTED_IP"] || null;
  const local = e["LOCAL"] === "1";
  const selfSigned = e["SELF_SIGNED"] === "1";
  const parts = { explicitLocal: local, domain, selfSigned, ip };
  return {
    repoDir: e["REPO_DIR"] || process.cwd(),
    stateDir: e["STATE_DIR"] || "/state",
    stack: e["ELSEDESK_STACK"] || "elsedesk",
    envFile: e["ENV_FILE"] || ".env",
    streamer,
    mode: computeMode(parts),
    dataHostDir: e["DATA_HOST_DIR"] || "/var/lib/elsedesk/data",
    domain,
    ip,
    detectedIp,
    explicitLocal: local,
    selfSigned,
    acmeEmail: e["ACME_EMAIL"] || null,
    httpPort: e["HTTP_PORT"] || (local ? "8088" : "80"),
    httpsPort: e["HTTPS_PORT"] || (local ? "8443" : "443"),
    memBytes: e["DESKTOP_MEM_BYTES"] || "0",
  };
}

const IP_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

/** RFC1918 / link-local / CGNAT — addresses NOT reachable from the internet. A NAT'd cloud
 *  host (AWS/GCP/Azure) shows one of these on its interface while its real public IP is out
 *  of view, so we must never let it become the accepted web address. */
function isPrivateIp(ip: string): boolean {
  return (
    /^10\./.test(ip) ||
    /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(ip) ||
    /^169\.254\./.test(ip) ||
    /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(ip) // CGNAT, 100.64.0.0/10
  );
}

/**
 * Settle the web address when it was not given explicitly (no DOMAIN, no LOCAL=1).
 * The golden path (requirements §7): no domain → a real HTTPS cert on
 * <ip-with-dashes>.sslip.io. We ALWAYS ask for the public IP here — we never
 * press-Enter-accept a detected value, because on NAT'd clouds that value is the private
 * address and would bake a dead sslip.io name. The detected IP is shown only as a hint
 * (flagged when it looks private), and an empty answer is refused. Local plain-HTTP mode is
 * reachable only via an explicit LOCAL=1, never a blank answer.
 */
async function confirmSite(inp: SetupInputs, p: Prompter): Promise<void> {
  if (inp.mode === "domain" || inp.explicitLocal) return;
  if (inp.ip) return; // an explicit PUBLIC_IP is deliberate — honor it without prompting

  const hint = inp.detectedIp
    ? isPrivateIp(inp.detectedIp)
      ? `Detected ${inp.detectedIp}, but that is a PRIVATE/NAT address (normal on AWS/GCP/Azure) — it will NOT work from a browser. Use the server's PUBLIC IP.\n`
      : `Detected server IP: ${inp.detectedIp} (type it below to use it).\n`
    : "";
  for (;;) {
    const answer = (
      await p.ask(`${hint}Type the server's PUBLIC IP (free HTTPS via sslip.io) or a domain: `)
    ).trim();
    if (answer === "") {
      process.stdout.write(
        "  Please type your server's public IP or a domain. (For local plain-HTTP mode, press Ctrl-C and re-run with LOCAL=1.)\n",
      );
      continue;
    }
    if (IP_RE.test(answer)) inp.ip = answer;
    else inp.domain = answer;
    break;
  }
  inp.mode = computeMode(inp);
}

function randomSecret(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * Guard a re-run against silently changing the access password.
 *
 * The access password IS the encryption key: the data volume is keyed to it, and only
 * that password can unlock or re-key it (the panel's "Change password" does the re-key).
 * Setup only writes the password HASHES — it never touches the volume. So if a re-run
 * wrote a NEW access hash while the old volume still exists, login would pass (new hash)
 * but the unlock would fail (old key): the "Something went wrong" dead-end.
 *
 * So: if creds.json already exists, the typed access password MUST match the current one.
 * If it does, this is a normal re-run (same password, maybe new streamer/ports/duress) —
 * proceed. If it doesn't, refuse and point to the two safe paths. Returns false to stop.
 *
 * We check creds.json (already mounted), not the volume: a volume only exists AFTER a
 * login, which needs creds.json — so this never lets a real mismatch through. It can
 * over-refuse a box that was set up but never logged in (no volume yet, harmless to
 * change); the precise volume check is on the roadmap.
 */
async function guardPasswordChange(credsFile: string, access: string): Promise<boolean> {
  let existing;
  try {
    existing = await loadCredentials(credsFile);
  } catch (err) {
    // No creds yet → fresh box, nothing to protect. A malformed file is the only other
    // case; fail loud rather than silently overwrite creds that a volume may depend on.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw err;
  }
  if ((await classify(access, existing)) === "access") return true; // same password → OK

  process.stdout.write(
    "\nThis box is already set up, and that password is different from the current one.\n\n" +
      "Setup can't change your password: your data is encrypted with the current one, and\n" +
      "only that password can unlock or re-key it. Writing a new password here would lock\n" +
      "you out of your existing data. Nothing was changed.\n\n" +
      "What you can do:\n" +
      "  - Keep it: run setup again and enter your CURRENT password.\n" +
      "  - Change the password safely: log in and use the panel (Change password).\n" +
      "  - Start fresh (ERASES your encrypted data):\n" +
      "      local dev:  sh scripts/dev/dev-down.sh --wipe\n" +
      '      a server:   the guide\'s "Remove ElseDesk" page, then install again\n',
  );
  return false;
}

/**
 * Ask for the entrance. Returns the base path to write to .env (GATE_BASE):
 *   "/<word>" -> decoy ON (the default): the gate moves under /<word>; strangers who hit
 *                any other path just see a blank page.
 *   ""        -> no decoy: the gate stays at /login (a normal login-walled site) — for a
 *                box that is already private (a tunnel or VPN).
 *
 * Decoy is on by default: we show a generated word and Enter accepts it. `siteUrl` is the
 * box's base URL, shown so the user sees the exact entrance they're choosing. On a re-run
 * the current word is the suggestion, so Enter keeps it. See docs/design/decoy-front.md.
 */
async function chooseEntrance(p: Prompter, siteUrl: string, oldBase: string): Promise<string> {
  const oldWord = oldBase.startsWith("/") ? oldBase.slice(1) : "";
  process.stdout.write("\nHidden entrance (recommended) — hides your server from scanners.\n");
  process.stdout.write(
    "Your login moves to a secret path; anyone who does not know it just sees a blank page.\n" +
      "It is not written down anywhere for you, so pick something you can remember.\n",
  );
  // On a re-run, offer the current word; otherwise a fresh two-word suggestion.
  let suggestion = oldWord || suggestPrefix(2);
  for (;;) {
    process.stdout.write(`\n  Suggested:  ${suggestion}\n`);
    process.stdout.write(`  Your URL:   ${siteUrl}/${suggestion}\n\n`);
    process.stdout.write("  [Enter]  use this one\n");
    process.stdout.write("  r        another suggestion\n");
    process.stdout.write("  1        one short word instead (weaker — hides you from scanners,\n");
    process.stdout.write("           but a determined attacker could find it)\n");
    process.stdout.write("  own      type your own\n");
    process.stdout.write(
      "  off      no hidden entrance (only if you reach the box over a tunnel/VPN)\n",
    );
    const answer = (await p.ask("> ")).trim().toLowerCase();
    if (answer === "") return `/${suggestion}`;
    if (answer === "r") {
      suggestion = suggestPrefix(2);
      continue;
    }
    if (answer === "1") {
      const one = suggestPrefix(1);
      process.stdout.write(`  One-word entrance: ${siteUrl}/${one}\n`);
      return `/${one}`;
    }
    if (answer === "own") {
      for (;;) {
        const typed = await p.ask(
          "  Type your entrance word (letters, digits, - . _ ~; blank to go back): ",
        );
        if (typed === "") break; // cancel — back to the menu
        const check = validateWord(typed);
        if (check.ok) {
          if (/[A-Z]/.test(check.word)) {
            process.stdout.write(
              "  Note: the address is case-sensitive — type it exactly, capitals and all.\n",
            );
          }
          return `/${check.word}`;
        }
        process.stdout.write(`  ${check.reason}\n`);
      }
      continue;
    }
    if (answer === "off") {
      process.stdout.write(
        "  No hidden entrance — your login stays at /login. Use this only if the server is\n" +
          "  already private (a tunnel or VPN); otherwise scanners can find it.\n",
      );
      return "";
    }
    process.stdout.write("  (press Enter, or type r, 1, own, or off)\n");
  }
}

/** Keep an existing value from the old .env, or make a fresh one. Idempotent re-runs. */
function keep(old: Env, key: string, make: () => string): string {
  const existing = old.get(key);
  return existing && existing.length > 0 ? existing : make();
}

function siteFields(inp: SetupInputs): { site: string; tls: string } {
  // ACME email (optional) rides on the tls line so the Caddyfile stays static.
  const tlsWithEmail = inp.acmeEmail ? `tls ${inp.acmeEmail}` : "";
  switch (inp.mode) {
    case "domain":
      return { site: inp.domain ?? ":80", tls: tlsWithEmail };
    case "sslip":
      return { site: `${(inp.ip ?? "").replace(/\./g, "-")}.sslip.io`, tls: tlsWithEmail };
    case "selfsigned":
      return { site: `https://${inp.ip}`, tls: "tls internal" };
    case "local":
      return { site: ":80", tls: "" };
  }
}

export async function runSetup(): Promise<void> {
  const inp = inputsFromEnv();
  const p = new Prompter();
  try {
    await runSetupWith(inp, p);
  } finally {
    p.close();
  }
}

async function runSetupWith(inp: SetupInputs, p: Prompter): Promise<void> {
  process.stdout.write(`\nElseDesk setup — streamer: ${inp.streamer}\n\n`);

  // Read any existing env file once: a re-run keeps existing secrets and the entrance path.
  // envFile is ".env" for the default stack, ".env.<stack>" for a non-default (e2e) stack.
  const envPath = `${inp.repoDir}/${inp.envFile}`;
  const oldEnv = await readEnv(envPath);

  // 0. The web address (only asks when it wasn't set explicitly via DOMAIN/LOCAL).
  await confirmSite(inp, p);
  process.stdout.write(`Web address mode: ${inp.mode}\n\n`);

  // The box's web address, needed now so the entrance step can show the full URL.
  const site = siteFields(inp);
  const host = site.site.replace(/^https?:\/\//, "");
  const url = inp.mode === "local" ? `http://localhost:${inp.httpPort}` : `https://${host}`;

  // 1. The two passwords (hidden). Access unlocks; duress wipes and shows an empty desktop.
  process.stdout.write("Choose your ACCESS password (unlocks your desktop).\n");
  const access = await p.askSecretConfirmed("Access password", MIN_PASSWORD);

  // Guard a re-run: setup must not change an existing access password (see the helper).
  if (!(await guardPasswordChange(`${inp.stateDir}/creds.json`, access))) {
    process.exitCode = 1;
    return;
  }

  process.stdout.write("\nChoose your DURESS password — OPTIONAL but recommended.\n");
  process.stdout.write(
    "If someone forces you to log in, type this one instead: your real data is wiped\n",
  );
  process.stdout.write(
    "and an innocent empty desktop appears. Leave it blank to skip (you can add one\n",
  );
  process.stdout.write("later from the panel). It must be DIFFERENT from the access password.\n");
  let duress: string | null;
  for (;;) {
    duress = await p.askSecretConfirmedOptional("Duress password (blank to skip)", MIN_PASSWORD);
    if (duress === null) {
      process.stdout.write("  No duress password set — skipping.\n");
      break;
    }
    if (duress !== access) break;
    process.stdout.write("  Duress must differ from access. Try again.\n");
  }

  // 1b. The entrance (decoy on by default). "/<word>" -> decoy; "" -> login at /login.
  const base = await chooseEntrance(p, url, oldEnv.get("GATE_BASE") ?? "");

  // 2. Write the password hashes (creds.json). This is the only place passwords touch
  //    disk, and only as slow scrypt hashes.
  const creds = await makeCredentials(access, duress);
  await saveCredentials(`${inp.stateDir}/creds.json`, creds);
  process.stdout.write(`\nWrote password hashes → ${inp.stateDir}/creds.json\n`);

  // 3. Build .env (keeping existing secrets so a re-run does not break a live desktop).
  // The entrance URL to open/remember: /<word> with a decoy (it redirects to the login),
  // or the bare address with no decoy. In decoy mode this is the ONLY way in.
  const entrance = `${url}${base}`;
  const env: Env = new Map();
  // ELSEDESK_STACK drives every project/network/volume name; compose reads it from here to
  // interpolate them, so the file is self-contained (works with `docker compose --env-file`).
  env.set("ELSEDESK_STACK", inp.stack);
  env.set("COMPOSE_FILE", `docker-compose.yml:infra/compose/${inp.streamer}.yml`);
  env.set("STREAMER", inp.streamer);
  env.set("GATE_BASE", base); // "" = no decoy (gate at /login); "/<word>" = decoy on
  env.set("DATA_HOST_DIR", inp.dataHostDir);
  env.set("SITE_ADDRESS", site.site);
  env.set("SITE_URL", entrance); // the full browser URL — bootstrap prints it when up
  env.set("TLS_LINE", site.tls);
  env.set("HTTP_PORT", inp.httpPort);
  env.set("HTTPS_PORT", inp.httpsPort);
  // No SESSION_SECRET: the gate's session is one opaque in-memory token (no signing).
  env.set("DESKTOP_NAME", `${inp.stack}-desktop`);
  env.set("DESKTOP_MEM_BYTES", inp.memBytes);
  env.set("DESKTOP_PIDS_LIMIT", oldEnv.get("DESKTOP_PIDS_LIMIT") ?? "4096");
  env.set("DESKTOP_CPU_SHARES", oldEnv.get("DESKTOP_CPU_SHARES") ?? "512");
  env.set("DESKTOP_SHM_SIZE_BYTES", oldEnv.get("DESKTOP_SHM_SIZE_BYTES") ?? "1073741824");
  env.set("DESKTOP_READONLY_ROOT", oldEnv.get("DESKTOP_READONLY_ROOT") ?? "0");

  if (inp.streamer === "guacamole") {
    const rdpPass = keep(oldEnv, "RDP_PASSWORD", randomSecret);
    env.set("DESKTOP_IMAGE", "elsedesk-desktop-guac");
    env.set("DESKTOP_NETWORKS", `${inp.stack}-egress,${inp.stack}-desklink`);
    // "Restart everything" bounces these (guacd + the web app). Selkies has no separate
    // streamer container — the desktop is the streamer — so it sets none.
    env.set("STREAMER_HELPERS", "guacd guacamole");
    env.set("STREAMER_UPSTREAM", "guacamole:8080");
    env.set("GUAC_USER", "elsedesk"); // the username Caddy vouches for; read by our extension
    // The desktop is LinuxServer's rdesktop image: its account is "abc" (uid 911, home
    // /config). guacd + SFTP log in as abc with RDP_PASSWORD (set by the image's init).
    env.set("RDP_USER", "abc");
    env.set("RDP_PASSWORD", rdpPass);
    env.set("RDP_HOST", `${inp.stack}-desktop`);
    // Neutral name: it becomes the browser-tab title once the desktop is open, and the
    // login page is deliberately unbranded (stealth) — no product name here either.
    env.set("CONN_NAME", "Desktop");
    env.set(
      "DESKTOP_EXTRA_ENV",
      JSON.stringify({ PUID: "911", PGID: "911", TZ: "Etc/UTC", RDP_PASSWORD: rdpPass }),
    );
  } else {
    env.set("DESKTOP_IMAGE", "elsedesk-desktop-selkies");
    env.set("STREAMER_HELPERS", ""); // the Selkies desktop IS the streamer — nothing extra to bounce
    // streamlink (caddy ↔ desktop only), NOT the app network — the desktop must not be
    // able to reach the gate directly (rate-limit spoofing). See infra/compose/selkies.yml.
    env.set("DESKTOP_NETWORKS", `${inp.stack}-egress,${inp.stack}-streamlink`);
    env.set("STREAMER_UPSTREAM", `${inp.stack}-desktop:3000`);
    env.set("DESKTOP_EXTRA_ENV", JSON.stringify({ PUID: "911", PGID: "911", TZ: "Etc/UTC" }));
  }

  await writeEnv(envPath, env, "ElseDesk config");
  process.stdout.write(`Wrote config → ${envPath}\n`);

  process.stdout.write(`\nSetup done. When the stack is up, open:\n  ${entrance}\n`);
  if (isDecoy(base)) {
    process.stdout.write(
      `\nDecoy is ON. Remember that exact address — it is your only way in, and it is not\n` +
        `saved for you anywhere. Anyone who opens ${url} (or any other path) sees a blank page.\n`,
    );
  }
  process.stdout.write("\n");
}
