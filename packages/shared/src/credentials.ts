// The password store.
//
// Two slots, by POSITION (no labels on disk):
//   slot 0 = the access password   (normal login → unlock)
//   slot 1 = the duress password    (login → wipe, then a normal-looking empty desktop)
//           — OR, if the user skipped duress, a dead random hash no password can match.
// "No duress set", "duress set", and "post-duress" are byte-for-byte identical on disk
// (always two hashes), so skipping duress leaks nothing and can't be told apart.
//
// Honest limit (see SECURITY.md): two distinguishable hashes on disk reveal that a
// second password exists. gocryptfs is not a hidden-volume system. This protects
// against in-the-moment coercion, NOT against forensic disk analysis. We keep the file
// shape identical at all times (always exactly two slots) so a wipe leaves no
// "something changed" trace in this file.

import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { hashPassword, verifyPassword } from "./passwords.js";
import { writeJsonAtomic } from "./atomic.js";

export interface Credentials {
  readonly version: 1;
  /** Exactly two slots: [access, duress]. Position is the only role marker. */
  readonly slots: readonly [{ readonly hash: string }, { readonly hash: string }];
}

export type Match = "access" | "duress" | "none";

/** Build a fresh store from the access password and an OPTIONAL duress password (used by
 *  setup). If duress is null (the user skipped it), slot 1 gets a dead, unguessable hash —
 *  same shape as a real one, so the file never reveals whether duress is set. */
export async function makeCredentials(
  accessPassword: string,
  duressPassword: string | null,
): Promise<Credentials> {
  const [access, duress] = await Promise.all([
    hashPassword(accessPassword),
    hashPassword(duressPassword ?? randomBytes(32).toString("hex")), // null → dead slot
  ]);
  return { version: 1, slots: [{ hash: access }, { hash: duress }] };
}

/** Load the store from disk. Throws if missing or malformed (callers decide what to do). */
export async function loadCredentials(file: string): Promise<Credentials> {
  const parsed = JSON.parse(await readFile(file, "utf8")) as Credentials;
  if (
    parsed?.version !== 1 ||
    !Array.isArray(parsed.slots) ||
    parsed.slots.length !== 2 ||
    typeof parsed.slots[0]?.hash !== "string" ||
    typeof parsed.slots[1]?.hash !== "string"
  ) {
    throw new Error("credentials file is malformed");
  }
  return parsed;
}

/** Save the store atomically, owner-only (0600). */
export async function saveCredentials(file: string, creds: Credentials): Promise<void> {
  await writeJsonAtomic(file, creds, 0o600);
}

/**
 * Which password was typed? Always checks BOTH slots (no short-circuit) so the time
 * taken does not reveal which one matched.
 */
export async function classify(password: string, creds: Credentials): Promise<Match> {
  const [isAccess, isDuress] = await Promise.all([
    verifyPassword(password, creds.slots[0].hash),
    verifyPassword(password, creds.slots[1].hash),
  ]);
  if (isAccess) return "access";
  if (isDuress) return "duress";
  return "none";
}

/**
 * After a duress wipe: the duress password becomes the new access password, and the
 * duress slot is filled with a fresh RANDOM hash that no typed password can match. The
 * file keeps exactly two slots, so its shape is unchanged — no "a wipe happened" trace.
 */
export async function rotateAfterDuress(duressPassword: string): Promise<Credentials> {
  const [access, deadDuress] = await Promise.all([
    hashPassword(duressPassword),
    hashPassword(randomBytes(32).toString("hex")), // unguessable; plaintext discarded
  ]);
  return { version: 1, slots: [{ hash: access }, { hash: deadDuress }] };
}

/** Change one slot's password, returning a new store (does not touch disk). */
export async function withChangedSlot(
  creds: Credentials,
  slot: "access" | "duress",
  nextPassword: string,
): Promise<Credentials> {
  const nextHash = await hashPassword(nextPassword);
  const slots: [{ hash: string }, { hash: string }] = [
    { hash: creds.slots[0].hash },
    { hash: creds.slots[1].hash },
  ];
  slots[slot === "access" ? 0 : 1] = { hash: nextHash };
  return { version: 1, slots };
}
