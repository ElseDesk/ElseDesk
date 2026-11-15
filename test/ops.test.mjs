// Tests for ops' status publisher — the heartbeat. Run against compiled dist
// (npm test builds first). No Docker needed: the publisher swallows probe errors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { StatusPublisher } from "../packages/ops/dist/status.js";
import { mailboxPaths, readStatus } from "../packages/shared/dist/index.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Poll the observable output until `ok(value)` holds, instead of sleeping a fixed guess.
// A fire-and-forget status write lands late under load (node runs test files in parallel,
// and the write does an fsync + rename), so a fixed delay is flaky — we wait for the fact.
const poll = async (read, ok, { timeoutMs = 5000, stepMs = 5 } = {}) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() >= deadline) {
      throw new Error(
        `poll: condition not met within ${timeoutMs}ms (last: ${JSON.stringify(value)})`,
      );
    }
    await sleep(stepMs);
  }
};

// A dummy Docker object: every method access throws; the publisher must not care.
const noDocker = {};

test("status: beat() refreshes updatedAt without changing the state", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-st-"));
  try {
    const mb = mailboxPaths(dir);
    const publisher = new StatusPublisher(dir, "guacamole", noDocker, "desk", dir, "img");
    await publisher.publish("locked");
    const first = await readStatus(mb);
    assert.equal(first.state, "locked");

    await sleep(15); // let the clock advance, so a fresh write has a strictly newer stamp
    publisher.beat();
    // beat() is fire-and-forget (async fsync write); poll until it lands, rather than
    // guessing a fixed delay that starves under load.
    const second = await poll(
      () => readStatus(mb),
      (s) => s.updatedAt > first.updatedAt,
    );
    assert.equal(second.state, "locked", "a heartbeat never changes the state");
    assert.ok(second.updatedAt > first.updatedAt, "a heartbeat refreshes the timestamp");
    assert.equal(second.bootId, first.bootId);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("status: writes are serialized — the newest state always lands", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-st-"));
  try {
    const mb = mailboxPaths(dir);
    const publisher = new StatusPublisher(dir, "guacamole", noDocker, "desk", dir, "img");
    publisher.beat(); // enqueued first, with the old state…
    await publisher.publish("unlocking"); // …but every write reads the state at write time
    const s = await readStatus(mb);
    assert.equal(s.state, "unlocking", "a beat can never mask a state change");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("status: a heartbeat never pairs the old state with a new login", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-st-"));
  try {
    const mb = mailboxPaths(dir);
    // A slow Docker: each image inspect waits until the test releases it.
    const pending = [];
    const slowDocker = {
      inspectImageCreated: () => new Promise((resolve) => pending.push(() => resolve(null))),
    };
    const publisher = new StatusPublisher(dir, "guacamole", slowDocker, "desk", dir, "img");
    publisher.beat(); // reads state "locked", then waits on the inspect…
    await poll(
      () => pending.length,
      (n) => n === 1,
    );
    publisher.noteLogin("login-1"); // …while a login starts
    const unlocking = publisher.publish("unlocking");
    pending.shift()(); // the heartbeat's inspect returns: the heartbeat write lands
    await poll(
      () => pending.length,
      (n) => n === 1,
    ); // the "unlocking" write is now waiting on its own inspect
    const between = await readStatus(mb);
    assert.deepEqual(
      { state: between.state, lastLogin: between.lastLogin },
      { state: "locked", lastLogin: null },
    );
    pending.shift()();
    await unlocking;
    const after = await readStatus(mb);
    assert.equal(after.state, "unlocking");
    assert.equal(after.lastLogin, "login-1");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
