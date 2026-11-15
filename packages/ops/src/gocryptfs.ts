// gocryptfs wrapper. gocryptfs is an encrypted overlay filesystem: the cipher dir on
// disk holds only ciphertext + a wrapped master key (gocryptfs.conf); mounting it with
// the password exposes plaintext at the mountpoint. The plaintext lives in RAM/kernel
// only, never on disk.
//
// We shell out to the gocryptfs binary (it is small, widely reviewed, and packaged by
// the distro) and feed the password on stdin so it never appears in the process args.

import { spawn } from "node:child_process";
import { readFile, mkdir, rename, rm, access } from "node:fs/promises";
import { join, dirname, basename } from "node:path";

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(cmd: string, args: string[], stdin?: string): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
    if (stdin !== undefined) child.stdin.write(stdin);
    child.stdin.end();
  });
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Has the cipher dir ever been initialized? (gocryptfs.conf holds the wrapped key.) */
export async function isInitialized(cipherDir: string): Promise<boolean> {
  return exists(join(cipherDir, "gocryptfs.conf"));
}

/** Is the mountpoint currently a gocryptfs mount? (reads /proc/mounts). */
export async function isMounted(mountpoint: string): Promise<boolean> {
  try {
    const mounts = await readFile("/proc/mounts", "utf8");
    return mounts.split("\n").some((line) => {
      const parts = line.split(" ");
      return parts[1] === mountpoint && (parts[2]?.includes("fuse") ?? false);
    });
  } catch {
    return false;
  }
}

/** Initialize a fresh encrypted volume in `cipherDir`, keyed to `password`. */
export async function init(cipherDir: string, password: string): Promise<void> {
  await mkdir(cipherDir, { recursive: true });
  const r = await run("gocryptfs", ["-init", "-q", cipherDir], password + "\n");
  if (r.code !== 0) throw new Error(`gocryptfs -init failed: ${r.stderr || r.stdout}`);
}

/** Mount `cipherDir` at `mountpoint` using `password`. Returns false if the password is
 *  wrong (mount refused), throws on other errors. */
export async function mount(
  cipherDir: string,
  mountpoint: string,
  password: string,
): Promise<boolean> {
  await mkdir(mountpoint, { recursive: true });
  // -allow_other lets the desktop container's user read the mount through the shared
  // bind. Requires user_allow_other in /etc/fuse.conf (set in the ops image).
  const r = await run("gocryptfs", ["-q", "-allow_other", cipherDir, mountpoint], password + "\n");
  if (r.code === 0) return true;
  // gocryptfs exits 12 on a wrong password.
  if (r.code === 12) return false;
  throw new Error(`gocryptfs mount failed (${r.code}): ${r.stderr || r.stdout}`);
}

/** Unmount the volume. Tries the fuse helpers, then a plain umount. */
export async function unmount(mountpoint: string): Promise<void> {
  if (!(await isMounted(mountpoint))) return;
  const attempts: Array<[string, string[]]> = [
    ["fusermount", ["-u", mountpoint]],
    ["fusermount3", ["-u", mountpoint]],
    ["umount", [mountpoint]],
  ];
  for (const [cmd, args] of attempts) {
    const r = await run(cmd, args).catch(() => ({ code: -1 }) as RunResult);
    if (r.code === 0) return;
  }
  if (await isMounted(mountpoint)) throw new Error("could not unmount the volume");
}

/** The escalated unmount, for the hard lock path (call AFTER the desktop is killed):
 *  plain attempts first (they usually succeed once the holders are dead), then LAZY
 *  ones — "detach now, finish when the last user lets go". A lazy unmount removes the
 *  mount from the tree at once, so new opens fail immediately; only a process that
 *  already held an open file can keep reading, until it exits. Throws only if the
 *  volume is still mounted after everything. */
export async function unmountHard(mountpoint: string): Promise<void> {
  if (!(await isMounted(mountpoint))) return;
  const attempts: Array<[string, string[]]> = [
    ["fusermount3", ["-u", mountpoint]],
    ["umount", [mountpoint]],
    ["fusermount3", ["-u", "-z", mountpoint]],
    ["fusermount", ["-u", "-z", mountpoint]],
    ["umount", ["-l", mountpoint]],
  ];
  for (const [cmd, args] of attempts) {
    const r = await run(cmd, args).catch(() => ({ code: -1 }) as RunResult);
    if (r.code === 0) break;
  }
  if (await isMounted(mountpoint)) throw new Error("could not unmount the volume, even lazily");
}

/** Change the volume's password (rewraps the master key; no data re-encryption). */
export async function changePassword(
  cipherDir: string,
  oldPassword: string,
  newPassword: string,
): Promise<boolean> {
  const r = await run(
    "gocryptfs",
    ["-passwd", "-q", cipherDir],
    `${oldPassword}\n${newPassword}\n`,
  );
  if (r.code === 0) return true;
  if (r.code === 12) return false; // wrong old password
  throw new Error(`gocryptfs -passwd failed (${r.code}): ${r.stderr || r.stdout}`);
}

/**
 * Crypto-shred the current volume so the data becomes permanent garbage, INSTANTLY:
 * 1. overwrite + remove gocryptfs.conf (the only copy of the wrapped master key),
 * 2. rename the old cipher dir aside (instant) and put a fresh empty dir in its place.
 * The old bytes are deleted later in the background — the data is already unrecoverable
 * the moment the key is gone. Returns the path of the dir to delete in the background,
 * or null if there was nothing to shred.
 */
export async function shredVolume(cipherDir: string): Promise<string | null> {
  if (!(await isInitialized(cipherDir))) return null;
  const conf = join(cipherDir, "gocryptfs.conf");
  // `shred -u` overwrites the key file, then deletes it. The .catch covers "the shred
  // binary is missing" (a spawn error — the only thing run() rejects on); the plain rm
  // on the next line also covers "shred ran but failed" (run() RESOLVES with a non-zero
  // code, it does not throw). Either way the file is gone; unlink-without-overwrite as
  // the worst case is the accepted alpha limit (see SECURITY.md).
  await run("shred", ["-u", conf]).catch(() => rm(conf, { force: true }));
  await rm(conf, { force: true }).catch(() => {});
  // Move the whole old cipher dir aside so a fresh volume can take its place instantly.
  const aside = join(dirname(cipherDir), `.${basename(cipherDir)}-old-${Date.now()}`);
  await rename(cipherDir, aside);
  await mkdir(cipherDir, { recursive: true });
  return aside;
}
