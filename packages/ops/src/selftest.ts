// Host capability self-test, run once by the bootstrap BEFORE the stack starts.
//
// The one thing that must work for ElseDesk to work at all is the encrypted-volume
// mount: gocryptfs over FUSE. On some hosts it is silently blocked — most notably by the
// host AppArmor profile on /usr/bin/fusermount3 that recent Ubuntu (24.04+) ships, which
// refuses FUSE mounts outside a fixed mountpoint allow-list even when the container is
// apparmor:unconfined. Without this test the failure only shows up AFTER the user has set
// their passwords, as a mysterious "could not open the desktop".
//
// So we prove it up front: init a THROWAWAY volume with a random one-off password, mount
// it at a /mnt path (the same path class the real data volume uses), confirm it mounted,
// then unmount and delete it. No real data, no user password. Exit 0 on success; exit 1
// with a plain-language reason on failure, so the bootstrap can stop with clear advice.

import { mkdir, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import * as gocryptfs from "./gocryptfs.js";

// A sibling of the real mount base (also under /mnt, so the AppArmor check is identical),
// but a distinct dir so it never collides with real data.
const BASE = "/mnt/.elsedesk-selftest";
const CIPHER = `${BASE}/cipher`;
const PLAIN = `${BASE}/plain`;

export async function runSelftest(): Promise<void> {
  const password = randomBytes(18).toString("base64url"); // one-off, thrown away
  let failure: string | null = null;
  try {
    await gocryptfs.unmount(PLAIN).catch(() => {}); // clear any leftover from a crashed run
    await rm(BASE, { recursive: true, force: true });
    await mkdir(CIPHER, { recursive: true });
    await mkdir(PLAIN, { recursive: true });

    await gocryptfs.init(CIPHER, password);
    const ok = await gocryptfs.mount(CIPHER, PLAIN, password);
    if (!ok) throw new Error("the test volume refused its own password (unexpected)");
    if (!(await gocryptfs.isMounted(PLAIN))) {
      throw new Error("mount reported success but nothing is mounted");
    }
  } catch (err) {
    failure = (err as Error).message;
  } finally {
    // Always tear the test volume down, whatever happened (process.exit would skip this,
    // so we do it here and exit only afterwards).
    await gocryptfs.unmount(PLAIN).catch(() => {});
    await rm(BASE, { recursive: true, force: true }).catch(() => {});
  }

  if (failure) {
    console.error("ops: self-test FAILED — this host cannot mount the encrypted volume.");
    console.error(`ops: reason: ${failure}`);
    process.exit(1);
  }
  console.log("ops: self-test OK — this host can mount the encrypted volume.");
  process.exit(0);
}
