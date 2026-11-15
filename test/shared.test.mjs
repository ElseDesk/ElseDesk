// Tests for the shared security primitives. Run: npm test (node --test, zero deps).
// They run against the compiled dist, so `npm run build` must have run first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  hashPassword,
  verifyPassword,
  makeCredentials,
  classify,
  rotateAfterDuress,
  withChangedSlot,
  mailboxPaths,
  dropCommand,
  readCommands,
  deleteCommand,
  consumeCommands,
  supersedes,
  writeStatus,
  readStatus,
  writeResult,
  readResult,
} from "../packages/shared/dist/index.js";

test("password hash verifies and rejects", async () => {
  const h = await hashPassword("hunter2👍");
  assert.equal(await verifyPassword("hunter2👍", h), true);
  assert.equal(await verifyPassword("hunter3", h), false);
  // The round-trip above plus this shape check PIN the stored format to the code's
  // constants: if someone edits one without the other, this fails loudly.
  assert.match(h, /^\$scrypt\$ln=17,r=8,p=1\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.notEqual(h, await hashPassword("hunter2👍"), "fresh random salt per hash");
});

test("verify accepts exactly one stored shape (fail closed, never throw)", async () => {
  const salt = "aa".repeat(16); // 32 hex chars, like a real salt
  const key = "bb".repeat(32); // 64 hex chars, like a real key
  for (const bad of [
    "",
    "x",
    "scrypt$1$2",
    "$scrypt$garbage",
    `$scrypt$ln=17,r=8,p=1$${salt}$`, // empty key must NOT match everything
    `$scrypt$ln=17,r=8,p=1$$${key}`, // empty salt
    `$scrypt$ln=17,r=8,p=1$${salt}$${key.slice(0, 62)}`, // key too short to be real
    `$scrypt$ln=16,r=8,p=1$${salt}$${key}`, // not OUR params: no silent downgrade
    `$scrypt$ln=17,r=8,p=1$${salt.toUpperCase()}$${key}`, // not canonical hex
    "$argon2id$v=19$m=65536,t=3,p=1$c2FsdA$aGFzaA", // pre-scrypt hash: closed, re-run setup
  ]) {
    assert.equal(await verifyPassword("x", bad), false);
  }
});

test("classify tells access from duress from neither", async () => {
  const c = await makeCredentials("access-pw", "duress-pw");
  assert.equal(await classify("access-pw", c), "access");
  assert.equal(await classify("duress-pw", c), "duress");
  assert.equal(await classify("nope", c), "none");
});

test("rotateAfterDuress: old duress becomes access, shape unchanged, no re-entry to duress", async () => {
  const rotated = await rotateAfterDuress("duress-pw");
  assert.equal(rotated.slots.length, 2, "still exactly two slots (no wipe trace)");
  assert.equal(await classify("duress-pw", rotated), "access");
  // The duress slot is a random dead hash: the old duress pw must NOT match it as duress.
  assert.notEqual(await classify("duress-pw", rotated), "duress");
});

test("withChangedSlot changes only the named slot", async () => {
  const c = await makeCredentials("a-pw", "d-pw");
  const c2 = await withChangedSlot(c, "access", "a2-pw");
  assert.equal(await classify("a2-pw", c2), "access");
  assert.equal(await classify("d-pw", c2), "duress"); // duress untouched
  assert.equal(await classify("a-pw", c2), "none"); // old access gone
});

test("mailbox: drop → read (ordered) → delete", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-mb-"));
  try {
    const mb = mailboxPaths(dir);
    const id1 = await dropCommand(mb, { type: "login", password: "x" });
    const id2 = await dropCommand(mb, { type: "lock" });
    const pending = await readCommands(mb);
    assert.equal(pending.length, 2);
    assert.equal(pending[0].id, id1, "oldest first");
    assert.equal(pending[0].command.type, "login");
    assert.equal(pending[1].id, id2);
    await deleteCommand(mb, id1);
    const after = await readCommands(mb);
    assert.equal(after.length, 1);
    assert.equal(after[0].id, id2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("mailbox: status + result roundtrip, status file is 0600", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-mb-"));
  try {
    const mb = mailboxPaths(dir);
    await writeStatus(mb, {
      state: "running",
      updatedAt: 1,
      bootId: "b",
      diskFreeBytes: 10,
      diskTotalBytes: 20,
      uptimeSeconds: 5,
      imageBuiltAt: null,
      streamer: "guacamole",
    });
    const s = await readStatus(mb);
    assert.equal(s.state, "running");
    assert.equal(s.streamer, "guacamole");
    const { mode } = await statOf(mb.statusFile);
    assert.equal(mode & 0o777, 0o600, "status written owner-only");

    await writeResult(mb, { id: "r1", ok: false, error: "wrong-password" });
    const r = await readResult(mb, "r1");
    assert.equal(r.ok, false);
    assert.equal(r.error, "wrong-password");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("mailbox: a throwing handler cannot wedge the queue (the lock-now guarantee)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-mb-"));
  try {
    const mb = mailboxPaths(dir);
    // login is never superseded, so both really run — and the first one blows up.
    await dropCommand(mb, { type: "login", password: "x" });
    await dropCommand(mb, { type: "lock-now" });
    const seen = [];
    await consumeCommands(mb, async (env) => {
      seen.push(env.command.type);
      if (env.command.type === "login") throw new Error("boom");
    });
    assert.deepEqual(seen, ["login", "lock-now"], "the failure did not block the next command");
    assert.equal((await readCommands(mb)).length, 0, "both files consumed");

    // At-most-once: a second drain finds nothing to retry.
    const retried = [];
    await consumeCommands(mb, async (env) => retried.push(env.command.type));
    assert.deepEqual(retried, [], "a failed command is never retried");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("mailbox: the command file is gone before its handler runs (password hygiene)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-mb-"));
  try {
    const mb = mailboxPaths(dir);
    await dropCommand(mb, { type: "login", password: "secret" });
    let pendingDuringHandle = -1;
    await consumeCommands(mb, async () => {
      pendingDuringHandle = (await readCommands(mb)).length;
    });
    assert.equal(pendingDuringHandle, 0, "deleted on read, before handling");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("mailbox: commands dropped mid-drain are picked up, oldest first", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-mb-"));
  try {
    const mb = mailboxPaths(dir);
    await dropCommand(mb, { type: "reboot" });
    const seen = [];
    await consumeCommands(mb, async (env) => {
      seen.push(env.command.type);
      if (env.command.type === "reboot") await dropCommand(mb, { type: "lock" });
    });
    assert.deepEqual(seen, ["reboot", "lock"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("mailbox: lock-now skips queued slow commands — but never a login", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-mb-"));
  try {
    const mb = mailboxPaths(dir);
    await dropCommand(mb, { type: "reboot" });
    await dropCommand(mb, { type: "login", password: "x" });
    await dropCommand(mb, { type: "lock-now" });
    const seen = [];
    await consumeCommands(mb, async (env) => seen.push(env.command.type));
    // reboot is pointless once a lock-now is queued (the desktop dies anyway);
    // the login keeps its turn (a pending duress login must keep its wipe).
    assert.deepEqual(seen, ["login", "lock-now"]);
    assert.equal((await readCommands(mb)).length, 0, "skipped commands are consumed too");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("mailbox: the supersede table", () => {
  assert.equal(supersedes("lock-now", "lock"), true);
  assert.equal(supersedes("lock-now", "reboot"), true);
  assert.equal(supersedes("lock", "reboot"), true);
  // Never skipped: login (the duress wipe must happen) and change-password (a waiter).
  assert.equal(supersedes("lock-now", "login"), false);
  assert.equal(supersedes("lock-now", "change-password"), false);
  // Order matters: an older lock-now is not skipped by a later plain lock.
  assert.equal(supersedes("lock", "lock-now"), false);
  assert.equal(supersedes("reboot", "reboot"), false);
});

test("mailbox: malformed command files are dropped, not re-read forever", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-mb-"));
  try {
    const mb = mailboxPaths(dir);
    const id = await dropCommand(mb, { type: "reboot" });
    await writeFile(join(mb.cmdDir, "000000000000001-garbage.json"), "{not json");
    const pending = await readCommands(mb);
    assert.equal(pending.length, 1, "only the valid command is returned");
    assert.equal(pending[0].id, id);
    const names = await readdir(mb.cmdDir);
    assert.deepEqual(
      names.filter((n) => n.includes("garbage")),
      [],
      "the garbage file was deleted",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function statOf(path) {
  const { stat } = await import("node:fs/promises");
  return stat(path);
}
