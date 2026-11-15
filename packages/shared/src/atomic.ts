// Atomic file helpers.
//
// Write to a temp file in the SAME directory, fsync, then rename over the target.
// Rename on the same filesystem is atomic: a reader either sees the whole old file
// or the whole new file, never a half-written one. This matters for the mailbox,
// where the gate writes and ops reads at the same time.

import { open, rename, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";

/** Write `data` to `target` atomically (temp file + rename). Creates parent dir. */
export async function writeFileAtomic(
  target: string,
  data: string | Uint8Array,
  mode = 0o600,
): Promise<void> {
  const dir = dirname(target);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.${randomBytes(8).toString("hex")}.tmp`);
  const fh = await open(tmp, "wx", mode);
  try {
    await fh.writeFile(data);
    await fh.sync(); // flush to storage before the rename
  } finally {
    await fh.close();
  }
  await rename(tmp, target);
}

/** Write a JSON value atomically (pretty-printed, trailing newline). */
export async function writeJsonAtomic(target: string, value: unknown, mode = 0o600): Promise<void> {
  await writeFileAtomic(target, JSON.stringify(value, null, 2) + "\n", mode);
}
