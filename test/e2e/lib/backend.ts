// WHERE/HOW a stack runs — the "target" from config, as behaviour. A LocalBackend drives an
// isolated dev-up stack on this machine; a VpsBackend drives the real installer on a remote box
// over SSH. Everything that used to be an `if (this.vps)` branch in Stack lives here, in one of the
// two implementations. The STREAMER axis is NOT here — it's plain config (DRIVERS), i.e. parameters,
// not behaviour, so each backend just takes the streamer it was built for.

import { execSync } from "node:child_process";
import { ACCESS, DURESS, DRIVERS, PORT, HTTPS_PORT, type Streamer } from "./config.js";

// A vps backend runs the real installer on a remote box: every command runs there over SSH as root.
// The box's coordinates come from env: E2E_VPS_HOST (the ssh target), E2E_VPS_KEY, E2E_VPS_PUBLIC_IP
// (to keep the sslip HTTPS cert across a reset), E2E_VPS_REPO (absolute: `~` is /root under sudo).
const VPS = process.env.E2E_VPS_HOST ?? "";
const VPS_KEY = process.env.E2E_VPS_KEY ?? "";
// Where the real installer extracts the source (make-installer.sh → /opt/elsedesk). The harness'
// docker/compose commands run there over SSH as root.
const VPS_REPO = process.env.E2E_VPS_REPO ?? "/opt/elsedesk";
const VPS_PUBLIC_IP = process.env.E2E_VPS_PUBLIC_IP ?? "";
const VPS_DATA_DIR = process.env.E2E_VPS_DATA_DIR ?? "/var/lib/elsedesk/data"; // installer's default

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The entrance the setup CLI is fed on stdin: "off" (gate at /login) or a decoy word (gate at
 *  /<word>/login, every other path a blank 404). Formatting is shared by both backends. */
function formatEntrance(entrance: string): string {
  return entrance === "off" ? "off\\n" : `own\\n${entrance}\\n`;
}

/** Unmount + delete the encrypted data dir from inside the host/VM: nsenter into pid 1's mount
 *  namespace, which reaches a real host OR the Docker Desktop VM (where the local data dir lives). */
function wipeDataCmd(dataDir: string): string {
  return (
    `docker run --rm --privileged --pid=host alpine:3.22 nsenter -t 1 -m -- sh -c ` +
    `"fusermount -u ${dataDir}/plain 2>/dev/null || umount ${dataDir}/plain 2>/dev/null || true; rm -rf ${dataDir}/cipher ${dataDir}/plain"`
  );
}

/** We PIPE a command's stderr (don't stream it), so Docker's build/compose chatter stays out of the
 *  live CI log on success. When a command fails, execSync throws with the captured streams on the
 *  error — pull them out so run() can print the failing command's full output. Silent on success,
 *  everything on failure. */
function capturedOutput(e: unknown): string {
  const err = e as { stdout?: string; stderr?: string };
  return `${err.stdout ?? ""}${err.stderr ?? ""}`;
}

export interface Backend {
  /** compose/stack name for this backend (ELSEDESK_STACK). */
  readonly name: string;
  /** the env file dev-up/bootstrap wrote (`--env-file`). */
  readonly envFile: string;
  /** run a command in this backend's environment; "" on failure when allowFail. */
  run(cmd: string, opts?: { allowFail?: boolean }): string;
  /** one-time bring-up (build/prepare once per project). */
  bringUp(): void;
  /** cheap reset to a clean baseline for the given entrance ("off" or a decoy word). */
  reset(entrance: string): void;
  /** re-run setup like a real installer re-run: same creds, EXISTING volumes (no wipe) — so a test
   *  can prove data survives it. */
  rerunSetup(entrance: string): void;
  /** tear down after the whole run. */
  tearDown(): void;
  /** reboot the WHOLE host and wait until it's back + ops has reconciled. Vps only; `readState`
   *  lets it poll the chassis state without this module needing to know how Stack reads it. */
  rebootHost(readState: () => string | null): Promise<void>;
}

/** An isolated dev-up stack on this machine, over plain HTTP. */
export class LocalBackend implements Backend {
  constructor(private readonly streamer: Streamer) {}
  private get cfg() {
    return DRIVERS[this.streamer];
  }
  get name() {
    return this.cfg.stack;
  }
  get envFile() {
    return `.env.${this.name}`;
  }

  run(cmd: string, opts: { allowFail?: boolean } = {}): string {
    try {
      // Pipe stderr (don't stream it) so Docker's chatter stays out of the live log; on a real
      // failure we print what was captured (below) so it's still fully debuggable.
      return execSync(cmd, {
        cwd: process.cwd(),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    } catch (e) {
      if (opts.allowFail) return "";
      process.stderr.write(`\n─ docker output for the failed command ─\n${capturedOutput(e)}\n`);
      throw e;
    }
  }

  bringUp(): void {
    console.log(`▶ build ${this.name} — images + first up (streamer: ${this.cfg.streamer})`);
    this.run(`ELSEDESK_STACK=${this.name} sh scripts/dev/dev-down.sh --wipe`, { allowFail: true }); // clean slate
    this.run(
      // passwords: access, access, duress, duress; then "off" (no decoy) as the baseline.
      `printf '%s\\n%s\\n%s\\n%s\\noff\\n' '${ACCESS}' '${ACCESS}' '${DURESS}' '${DURESS}' | ` +
        `ELSEDESK_STACK=${this.name} HTTP_PORT=${PORT} HTTPS_PORT=${HTTPS_PORT} STREAMER=${this.cfg.streamer} sh scripts/dev/dev-up.sh`,
    );
  }

  private get dataDir() {
    return `/var/lib/${this.name}-data`; // dev-up's DATA_HOST_DIR (a VM-internal path)
  }
  private get composeCmd() {
    return `ELSEDESK_STACK=${this.name} COMPOSE_FILE=docker-compose.yml:infra/compose/${this.cfg.streamer}.yml docker compose --env-file ${this.envFile}`;
  }
  // The setup CLI, fed the passwords + entrance on stdin. Shared by reset (fresh) and rerunSetup
  // (a real re-run into the EXISTING volumes — setup is idempotent, keeping data + secrets).
  private setupCmd(entrance: string): string {
    const ent = formatEntrance(entrance);
    return (
      `printf '%s\\n%s\\n%s\\n%s\\n${ent}' '${ACCESS}' '${ACCESS}' '${DURESS}' '${DURESS}' | ` +
      `docker run --rm -i -e STREAMER=${this.cfg.streamer} -e LOCAL=1 -e DATA_HOST_DIR=${this.dataDir} ` +
      `-e ELSEDESK_STACK=${this.name} -e ENV_FILE=${this.envFile} -e HTTP_PORT=${PORT} -e HTTPS_PORT=${HTTPS_PORT} ` +
      `-e REPO_DIR=/repo -e STATE_DIR=/state -v '${process.cwd()}':/repo -v ${this.name}_state:/state elsedesk-cli setup` +
      // setup ran as root → .env.<stack> is root-owned; chown it back so a non-root host (CI) reads it.
      ` && docker run --rm -v '${process.cwd()}':/repo alpine:3.22 chown "$(id -u):$(id -g)" /repo/${this.envFile}`
    );
  }

  reset(entrance: string): void {
    console.log(`▶ reset ${this.name} — fresh data + creds (entrance: ${entrance})`);
    this.run(
      [
        `docker rm -f ${this.name}-desktop 2>/dev/null || true`,
        `${this.composeCmd} down 2>/dev/null || true`, // no -v: keep the volumes
        wipeDataCmd(this.dataDir),
        `docker volume rm ${this.name}_state 2>/dev/null || true`,
        `docker volume create ${this.name}_state`,
        this.setupCmd(entrance),
        `${this.composeCmd} up -d`,
      ].join(" && "),
    );
  }

  // A real re-run of the installer: re-run setup with the SAME creds into the EXISTING state + data
  // volumes (no wipe, no volume recreate) — so a test can prove your data survives it.
  rerunSetup(entrance: string): void {
    console.log(`▶ re-run setup on ${this.name} — keep data (entrance: ${entrance})`);
    this.run(
      [
        `docker rm -f ${this.name}-desktop 2>/dev/null || true`,
        `${this.composeCmd} down 2>/dev/null || true`,
        this.setupCmd(entrance),
        `${this.composeCmd} up -d`,
      ].join(" && "),
    );
  }

  tearDown(): void {
    this.run(`ELSEDESK_STACK=${this.name} sh scripts/dev/dev-down.sh --wipe`, { allowFail: true });
  }

  rebootHost(): Promise<void> {
    throw new Error("rebootHost is only for a vps backend");
  }
}

/** The real installer on a remote box, over real HTTPS. Every command runs there over SSH as root. */
export class VpsBackend implements Backend {
  readonly name = "elsedesk"; // the real installer's default stack
  readonly envFile = ".env";
  constructor(private readonly streamer: Streamer) {}
  private get cfg() {
    return DRIVERS[this.streamer];
  }

  run(cmd: string, opts: { allowFail?: boolean } = {}): string {
    try {
      // Run on the VPS as root. base64 the whole script so pipes/quotes survive SSH intact.
      const b64 = Buffer.from(`cd ${VPS_REPO} && ${cmd}`).toString("base64");
      const key = VPS_KEY ? `-i ${VPS_KEY}` : "";
      // Pipe stderr (don't stream it) — quiet on success, printed on failure (same as local).
      return execSync(
        `ssh ${key} -o StrictHostKeyChecking=accept-new ${VPS} "echo ${b64} | base64 -d | sudo sh"`,
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ).trim();
    } catch (e) {
      if (opts.allowFail) return "";
      process.stderr.write(`\n─ vps output for the failed command ─\n${capturedOutput(e)}\n`);
      throw e;
    }
  }

  bringUp(): void {
    if (!VPS) throw new Error("a vps backend needs E2E_VPS_HOST (the box to SSH to)");
    // The box is bootstrapped externally, so "up" is just the first reset (unless E2E_NO_RECREATE
    // says use it as-is).
    if (!process.env.E2E_NO_RECREATE) this.reset("off");
  }

  // The setup CLI, fed the passwords + entrance on stdin. Shared by reset (fresh) and rerunSetup.
  private setupCmd(entrance: string): string {
    const ent = formatEntrance(entrance);
    return (
      `printf '%s\\n%s\\n%s\\n%s\\n${ent}' '${ACCESS}' '${ACCESS}' '${DURESS}' '${DURESS}' | ` +
      `docker run --rm -i -e STREAMER=${this.cfg.streamer} -e PUBLIC_IP=${VPS_PUBLIC_IP} ` +
      `-e DATA_HOST_DIR=${VPS_DATA_DIR} -e REPO_DIR=/repo -e STATE_DIR=/state ` +
      `-v ${VPS_REPO}:/repo -v ${this.name}_state:/state elsedesk-cli setup`
    );
  }

  reset(entrance: string): void {
    console.log(`▶ reset ${this.name} (vps) — fresh data + creds (entrance: ${entrance})`);
    this.run(
      [
        `docker rm -f ${this.name}-desktop 2>/dev/null || true`,
        `docker compose down 2>/dev/null || true`, // no -v: keeps the cert (caddy_data) + config
        wipeDataCmd(VPS_DATA_DIR),
        `docker volume rm ${this.name}_state 2>/dev/null || true`,
        `docker volume create ${this.name}_state`,
        this.setupCmd(entrance),
        `docker compose up -d`,
      ].join(" && "),
    );
  }

  // A real re-run of the installer: re-run setup with the SAME creds into the EXISTING volumes
  // (no wipe) — setup is idempotent (keeps data + secrets), and this keeps the cert too.
  rerunSetup(entrance: string): void {
    console.log(`▶ re-run setup on ${this.name} (vps) — keep data (entrance: ${entrance})`);
    this.run(
      [
        `docker rm -f ${this.name}-desktop 2>/dev/null || true`,
        `docker compose down 2>/dev/null || true`,
        this.setupCmd(entrance),
        `docker compose up -d`,
      ].join(" && "),
    );
  }

  tearDown(): void {
    // leave the externally-managed real install alone
  }

  /** Two phases: wait for the machine to answer SSH again, THEN wait for ops to reconcile and write
   *  status. A real cloud reboot right after a heavy image build is slow, so the bounds are generous
   *  and we LOG how long each phase took. */
  async rebootHost(readState: () => string | null): Promise<void> {
    const t0 = Date.now();
    const since = () => Math.round((Date.now() - t0) / 1000);
    this.run("reboot", { allowFail: true }); // sudo reboot; the SSH connection drops (expected)
    await sleep(20_000); // let it actually go down before we start probing

    // Phase 1: the machine answers SSH again. We check ONLY reachability here (`true`) — NOT
    // `docker ps`, which runs as the unprivileged `ubuntu` user and always fails "permission
    // denied" (that user isn't in the docker group), so the box could be fully back and this would
    // never notice. Phase 2 confirms Docker + the stack are up via state() (which runs sudo'd).
    const key = VPS_KEY ? `-i ${VPS_KEY}` : "";
    const sshEnd = Date.now() + 300_000; // a real reboot after a big build can take minutes
    let sshBack = false;
    let lastErr = "no attempt made";
    while (Date.now() < sshEnd) {
      try {
        // Capture stderr so a PERSISTENT failure (bad key, auth, wrong host) is reported as such,
        // instead of being swallowed and mislabelled "box never came back".
        execSync(`ssh ${key} -o StrictHostKeyChecking=accept-new -o ConnectTimeout=8 ${VPS} true`, {
          stdio: ["ignore", "ignore", "pipe"],
        });
        sshBack = true;
        break;
      } catch (e) {
        lastErr = (e as { stderr?: Buffer }).stderr?.toString().trim() || (e as Error).message;
        await sleep(5_000);
      }
    }
    if (!sshBack)
      throw new Error(
        `VPS never answered SSH after reboot (${since()}s). Last SSH error: ${lastErr}`,
      );
    console.log(`[recovery] host back over SSH after ${since()}s`);

    // Phase 2: the daemon is up, but its restart policy still has to recreate the chassis and ops
    // has to write a fresh status (the mailbox is RAM-only, so it's empty after a reboot).
    const recEnd = Date.now() + 120_000;
    while (Date.now() < recEnd) {
      const st = readState();
      if (st !== null) {
        console.log(`[recovery] chassis reconciled (state=${st}) after ${since()}s`);
        return;
      }
      await sleep(5_000);
    }
    throw new Error(`VPS answered SSH but ops never wrote status after reboot (${since()}s)`);
  }
}
