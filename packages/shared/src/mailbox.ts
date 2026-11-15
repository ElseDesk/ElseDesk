// The mailbox: a RAM-only folder both sides can see. The gate can only DROP command
// files here; ops consumes them (delete on read — one attempt per command, see
// consumeCommands) and writes status/result files back.
//
// Layout (all under one tmpfs dir):
//   <mailbox>/cmd/<id>.json      a command, written by the gate, consumed by ops
//   <mailbox>/status.json        the current status, written by ops, read by the gate
//   <mailbox>/result/<id>.json   ops' answer to a command that needs one
//
// Command ids start with a zero-padded timestamp so a plain filename sort is also a
// time order (ops processes oldest first).

import { readdir, readFile, unlink, rm } from "node:fs/promises";
import { watch } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { writeJsonAtomic } from "./atomic.js";
import type { Command, Envelope, Status, Result } from "./protocol.js";

export interface MailboxPaths {
  readonly root: string;
  readonly cmdDir: string;
  readonly resultDir: string;
  readonly statusFile: string;
}

export function mailboxPaths(root: string): MailboxPaths {
  return {
    root,
    cmdDir: join(root, "cmd"),
    resultDir: join(root, "result"),
    statusFile: join(root, "status.json"),
  };
}

function newId(): string {
  // 15 digits keeps the timestamp sortable well past the year 33658.
  const ts = Date.now().toString().padStart(15, "0");
  return `${ts}-${randomBytes(6).toString("hex")}`;
}

// ---- gate side: drop a command, read status/result ----

/** Drop a command in the mailbox. Returns its id (use it to read the result later). */
export async function dropCommand(paths: MailboxPaths, command: Command): Promise<string> {
  const id = newId();
  const envelope: Envelope = { id, command };
  await writeJsonAtomic(join(paths.cmdDir, `${id}.json`), envelope);
  return id;
}

/** Read the current status, or null if ops has not written one yet. */
export async function readStatus(paths: MailboxPaths): Promise<Status | null> {
  return readJson<Status>(paths.statusFile);
}

/** Read the result for a command id, or null if ops has not answered yet. */
export async function readResult(paths: MailboxPaths, id: string): Promise<Result | null> {
  return readJson<Result>(join(paths.resultDir, `${id}.json`));
}

// ---- ops side: read + consume commands, publish status/result ----

/** List pending commands, oldest first. A malformed file is deleted and logged (ops
 *  side only calls this): garbage never gets valid by waiting, and leaving it would
 *  re-read + re-log it every second forever. */
export async function readCommands(paths: MailboxPaths): Promise<Envelope[]> {
  let names: string[];
  try {
    names = await readdir(paths.cmdDir);
  } catch {
    return [];
  }
  const jsonNames = names.filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort();
  const out: Envelope[] = [];
  for (const name of jsonNames) {
    const file = join(paths.cmdDir, name);
    const env = await readJson<Envelope>(file);
    if (env && env.id && env.command) {
      out.push(env);
    } else {
      console.error("mailbox: dropping malformed command file:", name);
      await unlink(file).catch(() => {});
    }
  }
  return out;
}

/**
 * Does a LATER pending command make an OLDER one pointless? Only the "the desktop is
 * going away anyway" cases — the end state is exactly what strict FIFO would reach,
 * just sooner. This is what keeps the emergency buttons from waiting behind a slow
 * desktop restart (~100 s). Never skipped: `login` (a pending duress login must keep
 * its wipe) and `change-password` (the gate is waiting on its result).
 */
export function supersedes(later: Command["type"], older: Command["type"]): boolean {
  switch (later) {
    case "lock-now":
      return older === "lock" || older === "reboot";
    case "lock":
      return older === "reboot";
    default:
      return false;
  }
}

/** Delete a consumed command file. */
export async function deleteCommand(paths: MailboxPaths, id: string): Promise<void> {
  await unlink(join(paths.cmdDir, `${id}.json`)).catch(() => {});
}

/**
 * Consume every pending command, oldest first. Each command is deleted BEFORE its
 * handler runs — exactly one attempt, ever (at-most-once). Two reasons:
 * - A command whose handler keeps failing must never sit at the head of the queue
 *   and block everything behind it ("lock now" must always get its turn).
 * - login / change-password files carry a plaintext password; the file must not
 *   outlive the read.
 * A handler failure is logged and the drain continues. Failures reach the user via
 * status/result files, not via retry (the no-retry rule: docs/architecture.md §3.1).
 */
export async function consumeCommands(
  paths: MailboxPaths,
  handler: (env: Envelope) => Promise<void>,
): Promise<void> {
  for (;;) {
    const pending = await readCommands(paths);
    const env = pending[0];
    if (!env) return;
    await deleteCommand(paths, env.id);
    // Emergency fast-path: skip (consume without running) a command that a later
    // pending one makes pointless, so lock-now never waits behind a slow restart.
    if (pending.slice(1).some((p) => supersedes(p.command.type, env.command.type))) {
      console.log(`mailbox: ${env.command.type} skipped (superseded)`);
      continue;
    }
    try {
      await handler(env);
    } catch (err) {
      console.error(`mailbox: ${env.command.type} failed:`, (err as Error).message);
    }
  }
}

/** Publish the current status (atomic). */
export async function writeStatus(paths: MailboxPaths, status: Status): Promise<void> {
  await writeJsonAtomic(paths.statusFile, status);
}

/** Publish a command result (atomic). */
export async function writeResult(paths: MailboxPaths, result: Result): Promise<void> {
  await writeJsonAtomic(join(paths.resultDir, `${result.id}.json`), result);
}

/** Delete an old result the gate has already read (best-effort housekeeping). */
export async function deleteResult(paths: MailboxPaths, id: string): Promise<void> {
  await unlink(join(paths.resultDir, `${id}.json`)).catch(() => {});
}

/**
 * Call `onChange` whenever a command may have arrived. Uses fs.watch when it works and
 * a slow poll as a backstop (fs.watch can miss events on some shared/tmpfs setups).
 * Returns a stop function.
 */
export function watchCommands(paths: MailboxPaths, onChange: () => void): () => void {
  let stopped = false;
  let watcher: ReturnType<typeof watch> | null = null;
  try {
    watcher = watch(paths.cmdDir, () => onChange());
    watcher.on("error", () => {}); // fall back to the poll below
  } catch {
    // directory may not exist yet; the poll will pick it up
  }
  // NOT unref'd: this poll is ops' heartbeat and must keep the process alive.
  const timer = setInterval(() => {
    if (!stopped) onChange();
  }, 1000);
  return () => {
    stopped = true;
    clearInterval(timer);
    watcher?.close();
  };
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    const text = await readFile(file, "utf8");
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Wipe the whole mailbox contents (used by ops at startup to drop stale commands). */
export async function clearMailbox(paths: MailboxPaths): Promise<void> {
  await rm(paths.cmdDir, { recursive: true, force: true }).catch(() => {});
  await rm(paths.resultDir, { recursive: true, force: true }).catch(() => {});
}
