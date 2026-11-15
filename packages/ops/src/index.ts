// Ops entrypoint. Reads commands from the mailbox and runs them ONE AT A TIME (the
// privileged actions must never overlap). Publishes status + per-command results.
//
// Ops has no network listener. Its only inputs are the mailbox files the gate drops;
// its only powers are the Docker socket and the crypto. That is the whole boundary.

import {
  mailboxPaths,
  consumeCommands,
  writeResult,
  clearMailbox,
  watchCommands,
  type Envelope,
  type MailboxPaths,
} from "@elsedesk/shared";
import { loadConfig } from "./config.js";
import { Docker } from "./docker.js";
import { DesktopManager } from "./desktop.js";
import { StatusPublisher } from "./status.js";
import { Lifecycle } from "./lifecycle.js";
import { runSelftest } from "./selftest.js";
import { mkdir } from "node:fs/promises";

async function main(): Promise<void> {
  const config = loadConfig();
  const mailbox = mailboxPaths(config.mailboxDir);
  const docker = new Docker(config.dockerSocket);
  const desktop = new DesktopManager(docker, config.desktop, config.plainHostDir);
  const status = new StatusPublisher(
    config.mailboxDir,
    config.streamer,
    docker,
    config.desktop.name,
    config.dataDir,
    config.desktop.image,
  );
  const life = new Lifecycle(config, desktop, status, docker);

  console.log(`ops: starting (streamer=${config.streamer})`);

  // Drop any stale commands from a previous run, then recreate the (now empty) command
  // and result dirs so the watcher and readers have something to look at.
  await clearMailbox(mailbox);
  await mkdir(mailbox.cmdDir, { recursive: true });
  await mkdir(mailbox.resultDir, { recursive: true });
  await life.reconcile();

  // Process commands one at a time. A simple queue guard prevents overlap even if the
  // watcher fires while we are still working. Consumption is at-most-once: the file is
  // deleted BEFORE the handler runs, so a failing command is reported (status/result)
  // instead of retried, and can never wedge the queue — see consumeCommands.
  let working = false;
  const pump = async (): Promise<void> => {
    if (working) return;
    working = true;
    try {
      await consumeCommands(mailbox, (env) => handle(env, life, mailbox));
    } finally {
      working = false;
    }
  };

  watchCommands(mailbox, () => void pump());
  void pump(); // handle anything already waiting

  // Heartbeat: re-publish the current status every 5 s in EVERY state, with a fresh
  // updatedAt — so the gate can tell a quiet ops from a dead one (the panel shows
  // "not responding" when the timestamp goes stale; see OPS_STALE_MS in the gate).
  // While running this also keeps uptime/disk live. Publisher writes are serialized,
  // so beating mid-command is safe.
  const heartbeat = setInterval(() => status.beat(), 5000);
  heartbeat.unref();
}

async function handle(env: Envelope, life: Lifecycle, mailbox: MailboxPaths): Promise<void> {
  const { command } = env;
  switch (command.type) {
    case "login":
      await life.login(env.id, command.password);
      return;
    case "lock":
    case "lock-now": {
      // Graceful lets apps close cleanly first; "lock now" is the immediate hard stop.
      // Either way the gate waits for this result before it ends the session.
      const outcome = await life.lock(command.type === "lock");
      await writeResult(mailbox, { id: env.id, ok: outcome.ok });
      return;
    }
    case "reboot":
      await life.reboot();
      return;
    case "restart-all": {
      // Like lock, the gate waits for this result before it ends the session.
      const outcome = await life.restartAll();
      await writeResult(mailbox, { id: env.id, ok: outcome.ok });
      return;
    }
    case "change-password": {
      const outcome = await life.changePassword(command.slot, command.current, command.next);
      await writeResult(mailbox, {
        id: env.id,
        ok: outcome.ok,
        ...(outcome.error ? { error: outcome.error } : {}),
      });
      return;
    }
    default: {
      const _exhaustive: never = command;
      void _exhaustive;
    }
  }
}

// `selftest` is a one-shot the bootstrap runs before the stack starts: prove this host
// can mount the encrypted volume, then exit. Everything else is the normal ops loop.
if (process.argv[2] === "selftest") {
  runSelftest().catch((err) => {
    console.error("ops: self-test crashed:", err);
    process.exit(1);
  });
} else {
  main().catch((err) => {
    console.error("ops: fatal:", err);
    process.exit(1);
  });
}
