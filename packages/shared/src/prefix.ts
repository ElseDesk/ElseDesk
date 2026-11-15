// Where the gate's pages live — one path segment, or none.
//
//   none (empty)  -> NO decoy: the gate sits at the root (/login, /panel, ...), and a
//                    stranger who hits / is sent to /login, like any normal login-walled
//                    site. Good when the box is already private (a tunnel or VPN).
//   a word        -> decoy: the gate moves under it (/<word>/login, ...) and every other
//                    path, including /, gets one boring blank 404 — so a scanner cannot
//                    tell the box apart from an empty web server. See
//                    docs/design/decoy-front.md.
//
// The value stored in .env (GATE_BASE) is the base path: "" for none, or "/<word>". This
// is the one place the rules live, shared by setup (checks the word the user types and
// suggests one) and the gate (turns GATE_BASE into a base path it can trust).

import { randomInt } from "node:crypto";

export type WordCheck = { ok: true; word: string } | { ok: false; reason: string };

/** Validate a decoy word the user typed. The only rule is that it must be a URL path
 *  segment that survives unchanged through the browser, Caddy (matcher AND config file),
 *  the gate, and .env — i.e. the URL "unreserved" set: letters (any case), digits, and
 *  `- . _ ~`. Anything else (spaces, `/ ? # % *`, accents, …) can be re-encoded or is
 *  special downstream, which would break the route or the config. No length floor and no
 *  shape rules (hyphens anywhere are fine) — the user picks freely; a short word is weaker,
 *  but that is their call (the generated default is strong; the password is the real wall,
 *  design doc §6/§8). Two carve-outs: "." and ".." are refused (URLs collapse them, which
 *  would break the route); uppercase is allowed but the path is case-sensitive, so setup
 *  warns to type it exactly. No blocklist: the gate routes a fixed set of named paths under
 *  the word, so no word can shadow the desktop. */
export function validateWord(input: string): WordCheck {
  const w = input.trim();
  if (w === "") return { ok: false, reason: "Empty — please type a word." };
  if (!/^[A-Za-z0-9._~-]+$/.test(w)) {
    return {
      ok: false,
      reason: "Use letters, digits and - . _ ~ only (no spaces or other punctuation).",
    };
  }
  if (w === "." || w === "..") {
    return { ok: false, reason: '"." and ".." are reserved by URLs — pick something else.' };
  }
  return { ok: true, word: w };
}

/** Turn the GATE_BASE value from .env into a base path the gate can trust:
 *   - empty / whitespace  -> "" (no decoy; gate at the root).
 *   - "/<valid word>"     -> "/<word>".
 *   - anything else (a bad hand-edit) -> "" (safe: the box still works at /login, just
 *     without the decoy — never a broken route).
 *  Setup writes a clean value, so the fallback only matters if someone edits .env by hand. */
export function normalizeBase(raw: string | undefined): string {
  const b = (raw ?? "").trim();
  if (b === "") return "";
  if (!b.startsWith("/")) return "";
  const check = validateWord(b.slice(1));
  return check.ok ? `/${check.word}` : "";
}

/** Decoy on? True when a base path is set (i.e. a word was chosen). */
export function isDecoy(base: string): boolean {
  return base !== "";
}

// --- suggesting a word ---
// A tiny pronounceable generator: alternate consonants and vowels, picked with a crypto
// RNG. No wordlist, no bit-packing. The output is nonsense but sayable/spellable, e.g.
// "bakolus-tinaraf". (Memorable REAL words need a wordlist — that's a roadmap item; here
// we keep the MVP dependency-free. See docs/design/decoy-front.md.)
//
// We drop the ambiguous consonants (c, q, w, x, y): 16 consonants (4 bits each) + 5 vowels
// (~2.32 bits each). A 7-letter word (CVCVCVC) is ~23 bits; two of them ~46 bits.
const CONSONANTS = "bdfghjklmnprstvz"; // 16
const VOWELS = "aeiou"; //  5

/** One pronounceable word of `length` letters: consonant, vowel, consonant, … */
function generateWord(length: number): string {
  let word = "";
  for (let i = 0; i < length; i++) {
    const set = i % 2 === 0 ? CONSONANTS : VOWELS; // even = consonant, odd = vowel
    word += set.charAt(randomInt(set.length));
  }
  return word;
}

/** Suggest a valid entrance word. `words` = 2 (default, ~46 bits) or 1 (weaker, ~25 bits).
 *  A single word is 8 letters (decent entropy on its own); two words are 7 each, joined by
 *  a hyphen (e.g. "bakolus-tinaraf"). Always passes validateWord. */
export function suggestPrefix(words = 2): string {
  const length = words === 1 ? 8 : 7;
  return Array.from({ length: words }, () => generateWord(length)).join("-");
}
