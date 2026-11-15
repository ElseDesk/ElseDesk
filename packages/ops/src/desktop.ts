// Manages the single desktop container. Ops OWNS its whole lifecycle: it is created
// only after the encrypted home is mounted, and removed on lock/destruct. Creating it
// after the mount is what makes the plaintext home visible inside it (proven in the
// mount-propagation de-risk), and recreating it each unlock gives a fresh writable
// layer so nothing leaks outside the encrypted home.

import { Docker } from "./docker.js";
import type { DesktopSpec } from "./config.js";

export class DesktopManager {
  constructor(
    private readonly docker: Docker,
    private readonly spec: DesktopSpec,
    private readonly plainHostDir: string,
  ) {}

  /** Create + start a fresh desktop container bound to the (already mounted) home. */
  async up(): Promise<void> {
    await this.removeIfExists();
    for (const net of this.spec.networks) await this.docker.ensureNetwork(net);
    const id = await this.docker.create(this.spec.name, {
      image: this.spec.image,
      env: Object.entries(this.spec.env).map(([k, v]) => `${k}=${v}`),
      // rslave: the desktop receives the gocryptfs mount ops made on the shared dir.
      binds: [`${this.plainHostDir}:${this.spec.homeTarget}:rslave`],
      networks: this.spec.networks,
      shmSizeBytes: this.spec.shmSizeBytes,
      memBytes: this.spec.memBytes,
      pidsLimit: this.spec.pidsLimit,
      cpuShares: this.spec.cpuShares,
      readonlyRoot: this.spec.readonlyRoot,
      tmpfs: this.spec.tmpfs,
      // seccomp=unconfined: modern GUI apps use syscalls the default profile blocks.
      // apparmor=unconfined: desktop apps sandbox themselves with bwrap (GTK's glycin
      // image loader; Flatpak) which needs unprivileged user namespaces — Ubuntu 24.04+
      // blocks those under the docker-default profile, which crashed the XFCE panel (black
      // screen). This drops one defense-in-depth layer on the DESKTOP only (already
      // seccomp-unconfined); at-rest/duress guarantees live in ops+crypto, not here.
      // Disclosed in SECURITY.md; tighten later with a userns-only profile (roadmap).
      securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
    });
    await this.docker.start(id);
    await this.docker.waitReady(id);
  }

  /** Graceful restart (keeps the same container; stays unlocked). */
  async reboot(): Promise<void> {
    const id = await this.docker.findByName(this.spec.name);
    if (!id) return;
    await this.docker.restart(id);
    await this.docker.waitReady(id);
  }

  /** Remove the desktop. `graceful` first sends SIGTERM and waits (apps close cleanly);
   *  otherwise it's a hard, immediate kill. */
  async down(graceful = false): Promise<void> {
    await this.removeIfExists(graceful);
  }

  async isRunning(): Promise<boolean> {
    const id = await this.docker.findByName(this.spec.name);
    if (!id) return false;
    return (await this.docker.inspect(id))?.running ?? false;
  }

  private async removeIfExists(graceful = false): Promise<void> {
    const id = await this.docker.findByName(this.spec.name);
    if (!id) return;
    // Graceful: stop with a grace period (SIGTERM → SIGKILL after timeout) so apps can
    // flush before the container is removed. Ignore stop errors (already-stopped, etc.).
    if (graceful) await this.docker.stop(id).catch(() => {});
    await this.docker.remove(id);
  }
}
