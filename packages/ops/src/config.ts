// Ops configuration, from the environment. Ops is the privileged half: it holds the
// Docker socket and does the crypto. It has NO network listener.
//
// Fixed paths (the cipher/plain dir names, /config, the Docker socket) are plain
// constants below, not env vars: nothing in the product sets them, and a knob nobody
// can turn only sends a reader hunting for a writer that doesn't exist.

import { envString, envInt, envStreamer, type Streamer } from "@elsedesk/shared";

export interface DesktopSpec {
  readonly image: string;
  readonly name: string;
  /** Docker networks the desktop joins. The first is primary (sets DNS + gateway); the
   *  rest are connected after create. This is how the egress contract is enforced: the
   *  desktop is the only container placed on an internet-facing network. */
  readonly networks: readonly string[];
  readonly shmSizeBytes: number;
  /** Hard memory cap in bytes (0 = no cap). Host-freeze protection. */
  readonly memBytes: number;
  /** Max processes (host-freeze protection). -1 = no cap. */
  readonly pidsLimit: number;
  /** CPU weight vs other containers. Lower than the chassis so the panel survives. */
  readonly cpuShares: number;
  readonly uid: number;
  /** Where the plaintext home is mounted inside the desktop. */
  readonly homeTarget: string;
  readonly readonlyRoot: boolean;
  /** Extra env for the desktop container. */
  readonly env: Record<string, string>;
  /** tmpfs mounts inside the desktop (path → options). Keeps writes off disk. */
  readonly tmpfs: Record<string, string>;
}

export interface OpsConfig {
  readonly mailboxDir: string;
  readonly credsFile: string;
  /** Ops' own view of the shared data dir (bind of dataHostDir, rshared). Kept under
   *  /mnt so the host's fusermount3 AppArmor profile permits the gocryptfs mount — see
   *  the DATA_DIR note in docker-compose.yml. */
  readonly dataDir: string;
  /** The SAME dir as the host sees it — needed when creating the desktop's bind mount. */
  readonly dataHostDir: string;
  readonly cipherDir: string;
  readonly plainDir: string;
  /** The host path of the plaintext dir, for the desktop's bind source. */
  readonly plainHostDir: string;
  readonly streamer: Streamer;
  readonly dockerSocket: string;
  readonly desktop: DesktopSpec;
  /** Our compose project name — used to find our own containers by label. */
  readonly composeProject: string;
  /** Streamer helper compose-service names to bounce on "restart everything" (e.g.
   *  guacd, guacamole). Empty for streamers where the desktop IS the streamer (Selkies). */
  readonly streamerHelpers: string[];
}

function envJson(name: string): Record<string, string> {
  const raw = process.env[name];
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    throw new Error(`${name} must be valid JSON`);
  }
}

// Writable paths the desktop needs on tmpfs (RAM, never disk): /tmp, /var/tmp, and
// /run — the real-box disk-at-rest measurement caught stray
// out-of-home writes in /var/tmp. They must allow exec (tmpfs defaults to noexec):
// the LinuxServer bases of BOTH desktop images run s6-overlay binaries from /run,
// and desktop apps use /tmp.
// NOT /var/log: those images ship a populated /var/log (nginx et al.) that a tmpfs
// would wipe; the xrdp log there is a capped, documented alpha trace instead.
const DESKTOP_TMPFS: Record<string, string> = {
  "/tmp": "rw,nosuid,nodev,exec",
  "/var/tmp": "rw,nosuid,nodev,exec",
  "/run": "rw,nosuid,nodev,exec",
};

export function loadConfig(): OpsConfig {
  const dataDir = envString("DATA_DIR", "/mnt/elsedesk"); // /mnt: cleared by fusermount3 AppArmor (see compose)
  const dataHostDir = envString("DATA_HOST_DIR");

  const networks = envString("DESKTOP_NETWORKS")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (networks.length === 0) throw new Error("DESKTOP_NETWORKS must list at least one network");

  const desktop: DesktopSpec = {
    image: envString("DESKTOP_IMAGE"),
    name: envString("DESKTOP_NAME", "elsedesk-desktop"),
    networks,
    shmSizeBytes: envInt("DESKTOP_SHM_SIZE_BYTES", 1024 * 1024 * 1024),
    memBytes: envInt("DESKTOP_MEM_BYTES", 0),
    pidsLimit: envInt("DESKTOP_PIDS_LIMIT", 4096),
    cpuShares: envInt("DESKTOP_CPU_SHARES", 512),
    uid: envInt("DESKTOP_UID", 911),
    homeTarget: "/config", // the volume contract: home is /config, uid 911 (requirements §1)
    readonlyRoot: envString("DESKTOP_READONLY_ROOT", "0") === "1",
    env: envJson("DESKTOP_EXTRA_ENV"),
    tmpfs: DESKTOP_TMPFS,
  };

  return {
    mailboxDir: envString("MAILBOX_DIR", "/mailbox"),
    credsFile: `${envString("STATE_DIR", "/state")}/creds.json`,
    dataDir,
    dataHostDir,
    cipherDir: `${dataDir}/cipher`, // ciphertext + the wrapped key — the only thing that persists
    plainDir: `${dataDir}/plain`, // the mountpoint; empty while locked
    plainHostDir: `${dataHostDir}/plain`,
    streamer: envStreamer(),
    dockerSocket: "/var/run/docker.sock", // compose bind-mounts the socket at exactly this path
    desktop,
    composeProject: envString("COMPOSE_PROJECT", "elsedesk"),
    streamerHelpers: envString("STREAMER_HELPERS", "").split(/\s+/).filter(Boolean),
  };
}
