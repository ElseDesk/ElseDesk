// The privileged actions, orchestrated. This is the heart of the security model, so a
// few rules are enforced here on purpose:
//
// 1. Ops re-derives access-vs-duress from its OWN copy of the hashes. It never trusts
//    the gate's view. A bug in the web-facing gate cannot cause a wipe.
// 2. A duress login and a normal login publish the SAME status sequence
//    (unlocking → running) and log the SAME lines. Nothing here reveals that a wipe
//    happened — not in status.json, not in the logs.
// 3. The wipe is instant (crypto-shred): the wrapped key is destroyed and the old cipher
//    dir is moved aside in O(1). Deleting the old bytes happens later, in the background.

import { chown } from "node:fs/promises";
import { rm } from "node:fs/promises";
import {
  classify,
  loadCredentials,
  saveCredentials,
  rotateAfterDuress,
  withChangedSlot,
  type Match,
} from "@elsedesk/shared";
import type { OpsConfig } from "./config.js";
import { Docker } from "./docker.js";
import { DesktopManager } from "./desktop.js";
import { StatusPublisher } from "./status.js";
import * as gocryptfs from "./gocryptfs.js";

/** Outcome of a command the gate needs an answer to (change-password, lock,
 *  lock-now), sent back as a mailbox result. */
export interface Outcome {
  ok: boolean;
  error?: string;
}

export class Lifecycle {
  constructor(
    private readonly config: OpsConfig,
    private readonly desktop: DesktopManager,
    private readonly status: StatusPublisher,
    private readonly docker: Docker,
  ) {}

  /** Reflect reality at startup: keep an in-progress session, else come up locked. */
  async reconcile(): Promise<void> {
    const mounted = await gocryptfs.isMounted(this.config.plainDir);
    const running = await this.desktop.isRunning();
    if (mounted && running) {
      await this.status.publish("running");
      return;
    }
    // Anything else (fresh boot, half state) → clean, locked. This is the "a rebooted
    // box reveals nothing" property. Fast (non-graceful): there are no user apps to
    // protect in a half-state, and a frozen leftover shouldn't stall startup.
    // lock() never throws; if even its hard pass fails it has published "error".
    await this.lock(false);
  }

  /** A login attempt. Ops decides access vs duress itself. Uniform status + logs.
   *  `id` is the mailbox envelope id of this login command — stamped into status so the
   *  gate waits for the desktop THIS login brings up (see Status.lastLogin). */
  async login(id: string, password: string): Promise<void> {
    let match: Match;
    try {
      const creds = await loadCredentials(this.config.credsFile);
      match = await classify(password, creds);
    } catch {
      // Deliberately no error detail: this log line must be identical for every
      // failure cause, so nothing about the credentials file can leak.
      console.error("ops: login failed");
      await this.status.publish("error");
      return;
    }
    if (match === "none") {
      // The gate pre-verifies, so this is unexpected; do nothing and stay put.
      return;
    }

    // Stamp the status with THIS login before publishing any state. From here the gate
    // stops trusting a stale "running" left by the previous desktop and waits for the one
    // we are about to bring up. Set for access and duress alike — it reveals nothing.
    this.status.noteLogin(id);

    console.log("ops: login"); // SAME line for access and duress
    await this.status.publish("unlocking");

    // Continue-your-work: Sign out keeps the desktop + its apps running (see the panel
    // copy and requirements §"Sessions"). So an ACCESS re-login while the box is still
    // unlocked and the desktop is still up must RE-ATTACH to that running desktop, not
    // rebuild it — otherwise signing back in silently kills your open apps.
    //
    // Duress still rebuilds (it must shred + replace the volume). This access/duress
    // divergence exists ONLY in the already-unlocked case. From a LOCKED box — the state
    // a seized/rebooted machine is actually in, and the one the deniability guarantee is
    // about — both still run the identical build path below, so nothing here weakens
    // duress for the threat that matters. (Whether this trade of perfect access/duress
    // symmetry for the continue-your-work UX is acceptable is on the roadmap.)
    if (
      match === "access" &&
      (await gocryptfs.isMounted(this.config.plainDir)) &&
      (await this.desktop.isRunning())
    ) {
      await this.status.publish("running");
      console.log("ops: desktop running"); // SAME line as a fresh unlock
      return;
    }

    try {
      // Start from a clean slate. If a previous session is still mounted (a re-login, or
      // duress typed while already unlocked), tear it down first — we must unmount before
      // a duress wipe can shred and replace the volume. The escalating teardown, so a
      // busy unmount cannot block the unlock; the same code runs for access and duress.
      await this.teardown(false);
      if (match === "access") await this.doAccessUnlock(password);
      else await this.doDuressUnlock(password);
      await this.desktop.up();
      await this.status.publish("running");
      console.log("ops: desktop running"); // SAME line for both
    } catch (err) {
      // The operational error (mount/docker/etc.) is identical for access and duress, so
      // logging it does not reveal which password was used — it's genuinely useful.
      console.error("ops: unlock failed:", (err as Error).message);
      await this.status.publish("error");
    }
  }

  private async doAccessUnlock(password: string): Promise<void> {
    // First-ever unlock: the volume does not exist yet → create it keyed to this
    // password. Nothing is written to disk until this moment.
    if (!(await gocryptfs.isInitialized(this.config.cipherDir))) {
      await gocryptfs.init(this.config.cipherDir, password);
    }
    const ok = await gocryptfs.mount(this.config.cipherDir, this.config.plainDir, password);
    if (!ok) throw new Error("mount refused");
    await this.afterMount();
  }

  private async doDuressUnlock(password: string): Promise<void> {
    // Instant crypto-shred: destroy the wrapped key, move the old cipher dir aside.
    const oldDir = await gocryptfs.shredVolume(this.config.cipherDir);
    // Provision a fresh empty volume keyed to the duress password.
    await gocryptfs.init(this.config.cipherDir, password);
    const ok = await gocryptfs.mount(this.config.cipherDir, this.config.plainDir, password);
    if (!ok) throw new Error("mount refused");
    // The duress password becomes the new access password; the file keeps two slots so
    // its shape does not change (no "a wipe happened" trace).
    await saveCredentials(this.config.credsFile, await rotateAfterDuress(password));
    await this.afterMount();
    // Delete the old ciphertext bytes later — the data is already unrecoverable.
    if (oldDir) void rm(oldDir, { recursive: true, force: true }).catch(() => {});
  }

  /** After a successful mount: make the home writable by the desktop's user.
   *  A failure here is NOT swallowed, on purpose: under a fresh root-made mount, chown
   *  can only fail when the volume is already broken (gocryptfs died, disk I/O error) —
   *  and a loud "unlock failed" beats a normal-looking desktop that cannot save files.
   *  Duress-safe: access and duress both run this same step, so both fail identically. */
  private async afterMount(): Promise<void> {
    await chown(this.config.plainDir, this.config.desktop.uid, this.config.desktop.uid);
  }

  /** Secure the box: desktop gone, volume unmounted. `graceful` (the panel's Lock)
   *  lets apps close cleanly first; the emergency "Lock now" passes graceful=false.
   *  Never throws — a failing lock must report, not retry: it escalates to the hard
   *  pass first and only then answers {ok:false}. The outcome becomes the mailbox
   *  result the gate waits for before it ends the session (a silent half-lock is the
   *  one failure we cannot allow). Also used by reconcile() to clean up half-states. */
  async lock(graceful = true): Promise<Outcome> {
    try {
      await this.teardown(graceful);
    } catch (err) {
      // Even the hard pass could not free the volume. Say so everywhere: the log,
      // status (the front door fails closed on anything but "running"), the result.
      console.error("ops: lock failed:", (err as Error).message);
      await this.status.publish("error");
      return { ok: false };
    }
    await this.status.publish("locked");
    return { ok: true };
  }

  /** Desktop gone + volume unmounted, in two passes: a polite one, then a hard one —
   *  force-remove the desktop (SIGKILL; open files inside it die with it), then the
   *  escalated unmount. Throws only if the volume is still mounted after both. */
  private async teardown(graceful: boolean): Promise<void> {
    try {
      await this.desktop.down(graceful);
      await gocryptfs.unmount(this.config.plainDir);
      return;
    } catch (err) {
      console.error("ops: teardown escalating:", (err as Error).message);
    }
    await this.desktop.down(false).catch(() => {}); // tolerate "already gone" / docker errors
    await gocryptfs.unmountHard(this.config.plainDir);
  }

  async reboot(): Promise<void> {
    if (!(await gocryptfs.isMounted(this.config.plainDir))) return; // locked → nothing to do
    await this.status.publish("unlocking");
    try {
      await this.desktop.reboot();
      await this.status.publish("running");
    } catch (err) {
      // Report and stop — the panel's Reset is the retry. Without this catch the
      // command would wedge the queue and the panel would show "Starting…" forever.
      console.error("ops: reboot failed:", (err as Error).message);
      await this.status.publish("error");
    }
  }

  /** "Restart everything": the recovery hammer for when a plain desktop restart is not
   *  enough. Secure the box (lock: desktop down + volume unmounted), then bounce the
   *  streamer helper containers so a wedged streamer is cleared too. Ends LOCKED — the
   *  user signs in again, which remounts fresh and builds a fresh desktop, so the whole
   *  path is new. We deliberately do NOT restart the gate/caddy/ops core (that would cut
   *  the panel out from under the user and drop the encrypted mount ops holds). A full
   *  host reboot — the only thing that also restarts that core — stays the power-cycle /
   *  future "restart server" escalation. */
  async restartAll(): Promise<Outcome> {
    const locked = await this.lock(true); // secure first; publishes locked or error itself
    if (!locked.ok) return locked;
    try {
      const bounced = await this.docker.restartServices(
        this.config.composeProject,
        this.config.streamerHelpers,
      );
      if (bounced.length > 0) console.log(`ops: restarted streamer (${bounced.join(", ")})`);
    } catch (err) {
      // The lock already succeeded (the box is secure); a streamer bounce failure must
      // not turn a good lock into a failure. Log it; the next login rebuilds anyway.
      console.error("ops: restart-all streamer bounce failed:", (err as Error).message);
    }
    return { ok: true };
  }

  async changePassword(slot: "access" | "duress", current: string, next: string): Promise<Outcome> {
    try {
      const creds = await loadCredentials(this.config.credsFile);
      // Authorize with the CURRENT access password, whichever slot is being changed.
      if ((await classify(current, creds)) !== "access") {
        return { ok: false, error: "wrong-password" };
      }
      if (slot === "access") {
        // Rewrap the volume's master key with the new password (seconds, no re-encryption).
        const ok = await gocryptfs.changePassword(this.config.cipherDir, current, next);
        if (!ok) return { ok: false, error: "wrong-password" };
      }
      // Duress-slot change is just a new hash (it keys a FUTURE fresh volume, not this one).
      await saveCredentials(this.config.credsFile, await withChangedSlot(creds, slot, next));
      return { ok: true };
    } catch (err) {
      // Unexpected (unreadable creds file, a gocryptfs error). The gate shows its
      // generic message; the detail stays in this log.
      console.error("ops: change-password failed:", (err as Error).message);
      return { ok: false, error: "internal" };
    }
  }
}
