// Shared constants for the e2e suite. One place to change passwords, the canary, and the
// per-driver stack names + ports.

export const ACCESS = "test-access-pw";
export const DURESS = "test-duress-pw";

// The file we drop on the desktop. Its icon label is what OCR reads back off the stream;
// its contents are the canary we prove is ciphertext-only on disk.
export const CANARY_FILE = "ELSEDESK_E2E.txt";
export const CANARY_TEXT = "ELSEDESK-CANARY-7Q9X-PLAINTEXT";
export const ICON_TOKEN = "ELSEDESK"; // distinctive; survives xfdesktop's label truncation

// The streamers run one at a time, so they SHARE these host ports (separate ports would only
// buy parallel runs — not the MVP). Chosen to avoid a normal dev stack (which uses 8088/8443).
export const PORT = 8090;
export const HTTPS_PORT = 8453;

// Each streamer is its own isolated stack (see ELSEDESK_STACK in docker-compose.yml) — same ports,
// different names, and only one is up at a time.
export const DRIVERS = {
  guacamole: { streamer: "guacamole", stack: "elsedesk-test-guac" },
  selkies: { streamer: "selkies", stack: "elsedesk-test-selkies" },
} as const;

export type Streamer = keyof typeof DRIVERS;
export type Target = "local" | "vps";

// The decoy entrance the suite installs by DEFAULT — matching the product, which ships decoy-on
// (a secret prefix; every other path a blank 404). Most specs run with this; the one no-decoy
// special case opts out with `test.use({ entrance: "off" })`. A fixed, known word so the harness
// can navigate to it.
export const DECOY_WORD = "e2e-secret-entrance";

/** The gate's path prefix for a given entrance: "" for no-decoy (gate at /login), else `/<word>`
 *  (gate at /<word>/login; the desktop still owns "/", see docs/design/decoy-front.md §2). */
export function gateBase(entrance: string): string {
  return entrance === "off" ? "" : `/${entrance}`;
}

/** The attributes each Playwright project sets (see playwright.config.ts). Tests read THESE —
 *  never the project name. `entrance` is the setup entrance: "off" (no decoy) or a decoy word. */
export interface E2EOptions {
  streamer: Streamer;
  target: Target;
  entrance: string;
}

/** The base URL is DERIVED from the target, not passed in: local from the fixed port; vps from
 *  the box's public IP (the sslip domain the real cert was issued for). */
export function baseUrlFor(target: Target): string {
  if (target === "local") return `http://localhost:${PORT}`;
  const ip = process.env.E2E_VPS_PUBLIC_IP ?? "";
  return `https://${ip.replaceAll(".", "-")}.sslip.io`;
}
