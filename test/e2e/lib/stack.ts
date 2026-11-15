// The stack under test — the infra side (Docker + crypto), separate from the browser side.
// One `Stack` = one isolated, throwaway ElseDesk stack for a given streamer. It answers the
// DETERMINISTIC truths a browser can't see (the status file, whether the desktop container is up,
// whether the volume is mounted, whether user content is ciphertext on disk) and drives lifecycle.
// WHERE/HOW it runs — a local dev-up stack vs a real VPS — lives behind a `Backend` (backend.ts);
// Stack itself has no local-vs-vps branching.

import { expect } from "@playwright/test";
import { PORT, type Streamer, type Target } from "./config.js";
import { type Backend, LocalBackend, VpsBackend } from "./backend.js";

const PLAIN = "/mnt/elsedesk/plain"; // ops' view of the decrypted home (only while unlocked)
const CIPHER = "/mnt/elsedesk/cipher"; // ops' view of the on-disk ciphertext (always there)

export class Stack {
  private constructor(
    readonly streamer: Streamer,
    private readonly backend: Backend,
  ) {}

  get name() {
    return this.backend.name;
  }
  get port() {
    return PORT;
  }
  get opsContainer() {
    return `${this.name}-ops-1`;
  }
  get desktopContainer() {
    return `${this.name}-desktop`;
  }

  /** Build/prepare the stack ONCE per project (the worker fixture calls this). LOCAL: a full
   *  dev-up (build images + setup + up). VPS: the box is bootstrapped externally, so this is the
   *  first reset (unless E2E_NO_RECREATE uses it as-is). Each spec then calls reset() for a fresh
   *  baseline WITHOUT rebuilding. */
  static async up(streamer: Streamer, target: Target): Promise<Stack> {
    const backend = target === "vps" ? new VpsBackend(streamer) : new LocalBackend(streamer);
    const s = new Stack(streamer, backend);
    backend.bringUp();
    return s;
  }

  async down() {
    this.backend.tearDown();
  }

  /** Reset to a fresh baseline WITHOUT rebuilding — the cheap per-spec cleanup: stop the desktop,
   *  compose down (keep volumes/cert), wipe data + creds, re-run setup with `entrance`, up. So each
   *  spec starts clean and the decoy spec installs its own entrance without a full rebuild.
   *  `entrance`: "off" (gate at /login) or a decoy word (gate at /<word>/login). */
  async reset(entrance = "off") {
    this.backend.reset(entrance);
  }

  /** Re-run setup like a real installer re-run (same creds, existing volumes, no wipe) — for the
   *  "your data survives a re-run of the installer" guard. */
  async rerunSetup(entrance = "off") {
    this.backend.rerunSetup(entrance);
  }

  // --- deterministic assertions (what the pixels can't tell you) ---

  /** Current desktop state from ops' status file, or null if ops hasn't written one. */
  state(): string | null {
    try {
      return (
        (JSON.parse(this.exec(this.opsContainer, "cat /mailbox/status.json")) as { state?: string })
          .state ?? null
      );
    } catch {
      return null;
    }
  }
  desktopUp(): boolean {
    return (
      this.run(`docker ps -q --filter name=^/${this.desktopContainer}$`, { allowFail: true }) !== ""
    );
  }

  async waitRunning() {
    await expect
      .poll(() => this.state(), {
        timeout: 150_000,
        intervals: [1000],
        message: "ops never reported running",
      })
      .toBe("running");
  }

  /** Restart the whole stack like a reboot: compose down + up, KEEPING the data. This drops the
   *  FUSE mount and the desktop cleanly, so ops reconciles and comes up LOCKED, and all in-memory
   *  state (the gate's session + rate-limiter, caches) is cleared. */
  async restart() {
    console.log(`▶ restart ${this.name} — down + up, keep data`);
    const compose = `ELSEDESK_STACK=${this.name} COMPOSE_FILE=docker-compose.yml:infra/compose/${this.streamer}.yml docker compose --env-file ${this.backend.envFile}`;
    this.run(`docker rm -f ${this.desktopContainer}`, { allowFail: true });
    this.run(`${compose} down`, { allowFail: true }); // no -v: keep the data + state volumes
    this.run(`${compose} up -d`);
  }

  /** Reboot the WHOLE VPS (a real reboot, not just the stack) — vps only. Delegates to the backend,
   *  handing it a way to read the chassis state so it can wait for ops to reconcile. */
  async rebootHost() {
    await this.backend.rebootHost(() => this.state());
  }

  /** Put a file on the user's desktop (as the desktop user) so its icon appears in the stream.
   *  Fails loudly: a write that did not happen must not pass as "the icon never showed". */
  putFile(name: string, contents: string) {
    const cmd = `printf %s '${contents}' > /config/Desktop/${name} && chown 911:911 /config/Desktop/${name}`;
    this.run(`docker exec ${this.desktopContainer} sh -c ${shquote(cmd)}`);
  }

  /** Logs of every container in THIS stack (the compose services + the ops-managed desktop), for
   *  attaching to a FAILED test's report — so a human can see WHY from the container's own output
   *  (a desktop that came up wrong, an ops error) without re-running. Bounded tail so the artifact
   *  stays small. Best-effort: a container that's already gone just yields "". */
  collectLogs(): { name: string; log: string }[] {
    const names = this.run(`docker ps -a --format '{{.Names}}' --filter name=${this.name}`, {
      allowFail: true,
    })
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    return names.map((name) => ({
      name,
      log: this.run(`docker logs --tail 500 ${name} 2>&1`, { allowFail: true }),
    }));
  }

  /** For the report on a failure: ops' status file (what the gate saw), and the Desktop folder
   *  with exact times plus when xfdesktop started. It tells "file never written" from "written,
   *  but no icon". Best-effort, like collectLogs. */
  collectState(): { name: string; body: string }[] {
    const desktop =
      "date --rfc-3339=ns; ls -la --full-time /config/Desktop; echo; echo xfdesktop started:; ps -o lstart= -C xfdesktop || echo not running";
    return [
      { name: "ops-status.json", body: this.exec(this.opsContainer, "cat /mailbox/status.json") },
      { name: "desktop-folder.txt", body: this.exec(this.desktopContainer, desktop) },
    ];
  }

  /** The box is fully locked: status locked, desktop gone, volume unmounted. */
  async expectLocked() {
    await expect
      .poll(() => this.state(), {
        timeout: 30_000,
        intervals: [1000],
        message: "status never became locked",
      })
      .toBe("locked");
    expect(this.desktopUp(), "the desktop container should be gone").toBe(false);
    expect(
      this.exec(this.opsContainer, `ls -A ${PLAIN} || true`),
      "the volume should be unmounted (plain dir empty)",
    ).toBe("");
  }

  /** `plainToken` is readable in the mount while unlocked; none of `absentOnDisk` (nor
   *  `plainToken`) appears as plaintext in the ciphertext dir. */
  expectEncryptedAtRest(plainToken: string, ...absentOnDisk: string[]) {
    expect(this.grep(plainToken, PLAIN), "canary should be readable in the plaintext mount").toBe(
      true,
    );
    for (const t of [plainToken, ...absentOnDisk])
      expect(this.grep(t, CIPHER), `"${t}" must NOT be plaintext on disk`).toBe(false);
  }

  /** Ciphertext survives a lock (the honest at-rest story) — but still no plaintext. */
  expectCiphertextPersists(absentOnDisk: string) {
    expect(
      this.exec(this.opsContainer, `ls -A ${CIPHER}`),
      "ciphertext should persist after lock",
    ).not.toBe("");
    expect(this.grep(absentOnDisk, CIPHER), "still no plaintext on disk").toBe(false);
  }

  // --- low-level ---
  exec(container: string, cmd: string): string {
    return this.run(`docker exec ${container} sh -c ${shquote(cmd)}`, { allowFail: true });
  }
  private grep(pattern: string, dir: string): boolean {
    return (
      this.exec(
        this.opsContainer,
        `grep -rIl -- ${shquote(pattern)} ${dir} >/dev/null 2>&1 && echo yes || echo no`,
      ) === "yes"
    );
  }
  private run(cmd: string, opts: { allowFail?: boolean } = {}): string {
    return this.backend.run(cmd, opts);
  }
}

function shquote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
