// Builds and publishes status.json. Deliberately carries no "a wipe happened" signal:
// a duress unlock and a normal unlock produce the same states, in the same order.

import { statfs } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import {
  writeStatus,
  mailboxPaths,
  type DesktopState,
  type MailboxPaths,
  type Status,
  type Streamer,
} from "@elsedesk/shared";
import type { Docker } from "./docker.js";

export class StatusPublisher {
  private readonly mailbox: MailboxPaths;
  private readonly bootId = randomBytes(8).toString("hex");
  private lastState: DesktopState = "locked";
  // The login ops is currently bringing a desktop up for (the mailbox envelope id), or
  // null before any login this run. Carried in every status write so the gate can tell
  // THIS login's desktop from a stale one — see Status.lastLogin. Set once when a login
  // starts and kept across heartbeats and state changes.
  private lastLogin: string | null = null;
  // Writes are chained, so a heartbeat can never interleave with a state change and
  // land its (older) state last — the write that runs last always reads the newest
  // lastState (see writeNow).
  private chain: Promise<void> = Promise.resolve();

  constructor(
    mailboxDir: string,
    private readonly streamer: Streamer,
    private readonly docker: Docker,
    private readonly desktopName: string,
    private readonly dataDir: string,
    private readonly desktopImage: string,
  ) {
    this.mailbox = mailboxPaths(mailboxDir);
  }

  get state(): DesktopState {
    return this.lastState;
  }

  /** Record the login ops is now handling, so every following status write says which
   *  login brought this desktop up. Called the moment a login starts, before "unlocking"
   *  is published — so it covers both a full rebuild and an access re-attach. */
  noteLogin(id: string): void {
    this.lastLogin = id;
  }

  /** Publish a state change. Never throws: a status-write failure must not break the
   *  privileged action that called us. The gate just sees a stale state until the
   *  next successful write (and the stale timestamp itself says "not responding"). */
  async publish(state: DesktopState): Promise<void> {
    this.lastState = state;
    return this.enqueue();
  }

  /** Heartbeat: re-write the CURRENT state with a fresh `updatedAt`. The gate reads
   *  the timestamp to tell a quiet ops from a dead one (stale >15 s → the panel says
   *  "not responding"). Safe to call mid-command: writes are serialized, and each
   *  write reads the state at write time — a beat can never mask a state change. */
  beat(): void {
    void this.enqueue();
  }

  private enqueue(): Promise<void> {
    const next = this.chain.then(() => this.writeNow());
    this.chain = next; // writeNow never rejects, so the chain never breaks
    return next;
  }

  private async writeNow(): Promise<void> {
    // Read the state and the login together, before any await, so they always match.
    const state = this.lastState; // read at write time — the newest state wins
    const lastLogin = this.lastLogin;
    const unlocked = state === "running";
    const [disk, uptime, imageBuiltAt] = await Promise.all([
      unlocked ? this.disk() : Promise.resolve({ free: null, total: null }),
      unlocked ? this.uptime() : Promise.resolve(0),
      this.imageBuiltAt(),
    ]);
    const status: Status = {
      state,
      updatedAt: Date.now(),
      bootId: this.bootId,
      lastLogin,
      diskFreeBytes: disk.free,
      diskTotalBytes: disk.total,
      uptimeSeconds: uptime,
      imageBuiltAt,
      streamer: this.streamer,
    };
    try {
      await writeStatus(this.mailbox, status);
    } catch (err) {
      console.error("ops: status write failed:", (err as Error).message);
    }
  }

  private async disk(): Promise<{ free: number | null; total: number | null }> {
    try {
      const s = await statfs(this.dataDir);
      return { free: Number(s.bavail) * s.bsize, total: Number(s.blocks) * s.bsize };
    } catch {
      return { free: null, total: null };
    }
  }

  /** When the desktop image was built (epoch ms), or null. A local staleness signal. */
  private async imageBuiltAt(): Promise<number | null> {
    try {
      const created = await this.docker.inspectImageCreated(this.desktopImage);
      if (!created) return null;
      const t = Date.parse(created);
      return Number.isNaN(t) ? null : t;
    } catch {
      return null;
    }
  }

  private async uptime(): Promise<number> {
    try {
      const id = await this.docker.findByName(this.desktopName);
      if (!id) return 0;
      const st = await this.docker.inspect(id);
      if (!st?.running || !st.startedAt) return 0;
      const started = Date.parse(st.startedAt);
      if (Number.isNaN(started)) return 0;
      return Math.max(0, Math.floor((Date.now() - started) / 1000));
    } catch {
      return 0;
    }
  }
}
