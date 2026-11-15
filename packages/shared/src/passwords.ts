// Password hashing (KDF = key derivation function: turns a password into a fixed hash,
// slowly, so guessing is expensive).
//
// We use scrypt via Node's BUILT-IN crypto.scrypt (OpenSSL under the hood): zero
// dependencies, no native binary beyond Node itself, memory-hard (each guess costs
// real RAM, which blunts GPU/ASIC attacks).
//
// (Not argon2id: its extra margin buys little here — the same password also keys the
// data through gocryptfs's own scrypt, which a disk thief attacks directly — and it was
// our only runtime dependency, shipping a prebuilt native binary into every image.)
//
// Honest scope note (see SECURITY.md): this hash guards the LOGIN check in creds.json.
// The data AT REST is guarded by gocryptfs's own scrypt, which a disk attacker targets
// directly — so the login-hash choice matters most for an online guess (already
// rate-limited) or a partial leak of just creds.json.

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// The cost (OWASP's recommended scrypt setting). Plain words: N=2^17 makes each guess
// fill and walk 128·N·r bytes = 128 MiB of RAM, ~250 ms on a typical core — slow
// enough to hurt guessing, fast enough for a login. r=8 is the standard block size;
// p=1 means one lane (parallel lanes would let an attacker split the memory cost).
// maxmem must be raised: Node refuses scrypt above 32 MiB unless told otherwise.
const OPTIONS = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const SALT_BYTES = 16;
const KEY_BYTES = 32;

// The ONE stored shape we write and accept: the params are spelled out for a human
// reading creds.json, but the code parses NOTHING back from disk — the literal
// `ln=17,r=8,p=1` and the 32/64 hex lengths are OPTIONS/SALT_BYTES/KEY_BYTES above,
// written out. Change any constant → update this line too; the round-trip test fails
// loudly if they drift apart. If we ever raise the cost, old hashes simply stop
// matching — fail closed, on purpose (re-run setup or change the password). No
// parser, no silent downgrade.
const STORED = /^\$scrypt\$ln=17,r=8,p=1\$([0-9a-f]{32})\$([0-9a-f]{64})$/;

/** Node's callback scrypt as a promise, at our fixed cost. */
function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, OPTIONS, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** Hash a password: `$scrypt$ln=17,r=8,p=1$<salt hex>$<key hex>`, fresh random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await scryptAsync(password.normalize("NFC"), salt);
  return `$scrypt$ln=17,r=8,p=1$${salt.toString("hex")}$${key.toString("hex")}`;
}

/**
 * Check a password against a stored hash. Timing-safe: a well-formed stored value runs
 * scrypt at full cost whether or not the password matches, and the compare is
 * crypto.timingSafeEqual. Returns false (never throws) on any malformed stored value.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const m = STORED.exec(stored);
  const saltHex = m?.[1];
  const keyHex = m?.[2];
  if (!saltHex || !keyHex) return false;
  try {
    const key = await scryptAsync(password.normalize("NFC"), Buffer.from(saltHex, "hex"));
    return timingSafeEqual(key, Buffer.from(keyHex, "hex"));
  } catch {
    return false;
  }
}
