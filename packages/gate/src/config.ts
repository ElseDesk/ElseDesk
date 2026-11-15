// Gate configuration, all from the environment. Nothing secret is hard-coded.

import {
  envString,
  envInt,
  envStreamer,
  normalizeBase,
  isDecoy,
  type Streamer,
} from "@elsedesk/shared";

export interface GateConfig {
  readonly port: number;
  readonly mailboxDir: string;
  /** creds.json inside the read-only /state mount (written by setup, owned by ops). */
  readonly credsFile: string;
  readonly streamer: Streamer;
  /** The gate's base path: "" (no decoy — pages at the root: /login, /panel, …) or
   *  "/<word>" (decoy on — pages under the secret word). Set by setup via GATE_BASE. All
   *  gate routes and page links are built from this. */
  readonly base: string;
  /** Decoy front on? True whenever a base is set. When on, unknown/unauthed requests get a
   *  boring blank 404 instead of a redirect to the login page. */
  readonly decoy: boolean;
}

export function loadConfig(): GateConfig {
  // Sanitized in shared: an empty/garbage GATE_BASE becomes "" (no decoy — the box still
  // works at /login) rather than breaking routing. See prefix.ts.
  const base = normalizeBase(envString("GATE_BASE", ""));
  return {
    port: envInt("PORT", 8000, { min: 1 }),
    mailboxDir: envString("MAILBOX_DIR", "/mailbox"),
    credsFile: `${envString("STATE_DIR", "/state")}/creds.json`,
    streamer: envStreamer(),
    base,
    decoy: isDecoy(base),
  };
}
