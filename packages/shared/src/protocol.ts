// The mailbox protocol: the only language spoken across the web↔privileged boundary.
//
// The gate (web-facing, powerless) drops COMMAND files. Ops (privileged, no network)
// reads them, acts, and writes STATUS back. Ops may also write a per-command RESULT
// when the gate needs an answer (e.g. change-password succeeded or the current
// password was wrong).
//
// Rules that keep the security story honest:
// - Ops NEVER trusts the gate's classification of a password. The gate sends the typed
//   password; ops re-derives access-vs-duress from its own copy of the hashes. So a bug
//   or compromise in the web-facing gate cannot, by itself, cause a wipe.
// - STATUS must never reveal that a wipe happened. A duress unlock and a normal unlock
//   produce the SAME sequence of states and timings. No "destruct" state, no timestamps
//   of resets, no history.
// - Commands are CONSUMED ON READ: ops deletes the file, then acts — exactly one
//   attempt per command (at-most-once). A failing command is reported via status (and,
//   for lock, a result file); it is never retried and can never block the queue.

/** Which streamer module is running. */
export type Streamer = "guacamole" | "selkies";

/** What the desktop is doing. Note: "unlocking" covers BOTH a normal unlock and a
 *  duress wipe-then-unlock — on purpose, so status never leaks a wipe. */
export type DesktopState =
  | "locked" // no volume mounted; waiting for a password
  | "unlocking" // verifying + mounting (or wiping+reprovisioning) + starting the desktop
  | "running" // desktop up and reachable
  | "error"; // something went wrong; see ops logs (chassis logs, no session content)

/** A login attempt the gate forwards to ops. Ops decides access vs duress itself. */
export interface LoginCommand {
  readonly type: "login";
  /** The plaintext the user typed. Lives only in RAM (tmpfs mailbox); ops deletes the
   *  command file the moment it reads it. */
  readonly password: string;
}

/** Lock: gracefully stop + remove the desktop (apps get to close), then unmount the
 *  volume. Comes back needing the password. Answers with a result file: the gate
 *  confirms {ok} before it ends the session — a failed lock must never be silent. */
export interface LockCommand {
  readonly type: "lock";
}

/** Lock now: the emergency version of lock — hard-kill the desktop immediately (no
 *  graceful shutdown) and unmount. For "secure it this second"; may lose in-flight
 *  writes. Answers with a result file, like lock. */
export interface LockNowCommand {
  readonly type: "lock-now";
}

/** Reboot: graceful restart of the desktop container (keeps it unlocked). */
export interface RebootCommand {
  readonly type: "reboot";
}

/** Restart everything: the recovery "off and on again". Locks (desktop down + volume
 *  unmounted), then bounces the streamer helper containers; ends LOCKED. The user signs
 *  back in for a fully fresh desktop + mount + streamer. Answers with a result, like lock. */
export interface RestartAllCommand {
  readonly type: "restart-all";
}

/** Change one of the passwords. Sent from the authenticated panel; ops authorizes it
 *  by re-checking the current ACCESS password itself before any change. */
export interface ChangePasswordCommand {
  readonly type: "change-password";
  /** Which slot to change: the one you log in with, or the duress one. */
  readonly slot: "access" | "duress";
  /** The current access password (re-checked by ops before any change). */
  readonly current: string;
  /** The new password for the chosen slot. */
  readonly next: string;
}

export type Command =
  | LoginCommand
  | LockCommand
  | LockNowCommand
  | RebootCommand
  | RestartAllCommand
  | ChangePasswordCommand;

/** A command as it sits in the mailbox: an id (for ordering + result matching) + body. */
export interface Envelope {
  readonly id: string;
  readonly command: Command;
}

/** What ops publishes about the current state. Read by the gate for the panel + the
 *  post-login "unlocking…" screen. Deliberately carries no wipe signal. */
export interface Status {
  readonly state: DesktopState;
  /** epoch ms of the last update. */
  readonly updatedAt: number;
  /** Random id set once per ops start. Exposed via the status endpoint so a client can
   *  notice an ops restart; nothing in the gate itself consumes it yet. */
  readonly bootId: string;
  /** The id of the last login command ops has begun handling (the mailbox envelope id),
   *  or null before any. Lets the gate tell the desktop THIS login is bringing up from a
   *  stale "running" left by a previous desktop: right after a duress login the old
   *  desktop is still "running" for ~1 s, and without this the gate would route the
   *  browser straight into the teardown. It is just the gate-generated command id —
   *  identical in shape and timing for access and duress — so it carries no wipe signal. */
  readonly lastLogin: string | null;
  /** Free space on the filesystem backing the data dir (i.e. the host disk, NOT a
   *  per-user quota), in bytes, when unlocked; null when locked. */
  readonly diskFreeBytes: number | null;
  /** Total size of that same filesystem in bytes, when unlocked; null when locked. */
  readonly diskTotalBytes: number | null;
  /** Desktop container uptime in seconds; 0 when not running. */
  readonly uptimeSeconds: number;
  /** When the running desktop image was built (epoch ms), or null. Drives the panel's
   *  "images are N days old" nudge — a local staleness hint, no phone-home. */
  readonly imageBuiltAt: number | null;
  /** Which streamer module is configured. */
  readonly streamer: Streamer;
}

/** Ops' answer to a command that needs one (change-password, lock, lock-now).
 *  There is deliberately NO result for login: a login answer would be a new artifact
 *  on the duress path that we'd have to keep identical for access and duress forever.
 *  Login outcomes travel through status alone. */
export interface Result {
  readonly id: string;
  readonly ok: boolean;
  /** A short machine-readable reason on failure, e.g. "wrong-password". Never leaks
   *  anything about duress. */
  readonly error?: string;
}
