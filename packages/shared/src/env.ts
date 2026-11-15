// Reading configuration from the environment — the one way every package does it.
//
// The rules, kept deliberately simple:
// - missing or EMPTY counts as "not set" (compose passes empty strings for unset vars);
// - a fallback makes the variable optional; no fallback makes it required (throws);
// - envInt accepts any integer by default — some knobs use 0 or -1 to mean "no cap" —
//   and callers that need a floor say so with {min}.

import type { Streamer } from "./protocol.js";

/** Read a string env var. Throws when it is required (no fallback) and not set. */
export function envString(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`required env ${name} is not set`);
  }
  return v;
}

/** Read an integer env var (floored). `min` sets a lower bound; without it any
 *  integer is accepted (0 / -1 are legitimate "no cap" values for some knobs). */
export function envInt(name: string, fallback: number, opts: { min?: number } = {}): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  if (opts.min !== undefined && n < opts.min) throw new Error(`${name} must be >= ${opts.min}`);
  return Math.floor(n);
}

/** Read STREAMER and reject anything that is not a known streamer module. */
export function envStreamer(): Streamer {
  const raw = envString("STREAMER", "guacamole");
  if (raw !== "guacamole" && raw !== "selkies") {
    throw new Error(`STREAMER must be "guacamole" or "selkies", got "${raw}"`);
  }
  return raw;
}
