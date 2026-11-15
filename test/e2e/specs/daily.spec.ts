// A normal day at the desk — the everyday journey as one continuous session, plus the promise the
// box keeps: it is always there, always locked until you unlock it, and your data survives. Folds
// together what used to be four specs (happy-path + desktop + sessions + recovery): the box opens
// only with the right password and refuses a wrong one, the desktop is real and usable, files show
// up and are encrypted at rest, the session survives a reload, a restart brings it back LOCKED with
// your data intact, and locking secures everything.
//
// Lifecycle (see SCENARIOS.md §2): one clean locked baseline for the file (`beforeAll` reset). The
// steps run in order — a real session is a sequence — and the only state changes inside are ones a
// real user causes (a restart, a lock), each of them under test. No wipe happens inside a journey.

import { test, expect } from "../lib/fixtures.js";
import { ACCESS, CANARY_FILE, CANARY_TEXT, ICON_TOKEN } from "../lib/config.js";

const WRONG = "not-the-password"; // a plainly wrong password — must be refused; the box stays locked

test.beforeAll(async ({ stack, entrance }) => {
  await stack.reset(entrance);
}); // one clean locked baseline at this project's entrance (decoy on by default)

test("a normal day at the desk", async ({ app, stack }) => {
  await test.step("the box starts locked, and a wrong password is refused", async () => {
    await stack.expectLocked();
    const login = await app.open();
    await login.enterPassword(WRONG);
    await login.expectError(/wrong/i); // still on the login — not unlocked
  });

  const desktop =
    await test.step("the access password unlocks it → the desktop paints", async () => {
      const login = await app.open();
      const d = await login.signIn(ACCESS);
      await d.expectPainted();
      return d;
    });

  await test.step("the standard desktop icons are visible", async () => {
    await desktop.expectText("File System");
    await desktop.expectText("Home");
  });

  await test.step("the desktop icons match the saved snapshot", async () => {
    await desktop.matchIcons(); // a clean desktop — before we drop the canary
  });

  await test.step("a file we create shows up on the desktop", async () => {
    stack.putFile(CANARY_FILE, CANARY_TEXT);
    await desktop.expectText(ICON_TOKEN); // read back off the streamed pixels
  });

  await test.step("that file is encrypted at rest", () => {
    stack.expectEncryptedAtRest(CANARY_TEXT, ICON_TOKEN);
  });

  await test.step("clicking the Applications menu opens it", async () => {
    await desktop.click("Applications"); // find the label by OCR, click its coordinates
    await desktop.expectText(/Settings|Terminal|Log ?Out|About/); // a menu entry, visible once open
  });

  await test.step("a reload or the bare URL keeps you in the desktop — no second login", async () => {
    await desktop.reload();
    await desktop.expectPainted(); // if it bounced to a second login this would time out
    await desktop.reopen();
    await desktop.expectPainted();
  });

  await test.step("a restart brings it back locked — and your data survives", async () => {
    await stack.restart();
    await stack.expectLocked();
    const login = await app.open();
    await login.expectShown(); // the old session did not survive the restart
    await login.signIn(ACCESS); // re-unlock; same page, so `desktop` is valid again
    await desktop.expectPainted();
    expect(
      stack.exec(stack.desktopContainer, "ls -A /config/Desktop"),
      "your file must survive a restart",
    ).toContain(CANARY_FILE);
  });

  await test.step("Lock secures everything", async () => {
    const panel = await desktop.openPanel();
    await panel.lock();
    await stack.expectLocked();
    stack.expectCiphertextPersists(CANARY_TEXT);
    const login = await app.open();
    await login.expectShown(); // a locked box bounces back to the login
  });
});

// Availability on a real machine: after a full host reboot the box returns by itself, comes back
// LOCKED, and the data survives (requirements S14). VPS only — it reboots a real cloud box — so it
// skips locally. Shares the file's one baseline; runs as its own test() because it starts fresh
// (a reboot is a clean-slate event), like the restart above but for the whole host.
test("comes up locked after a real host reboot — and the data survives", async ({
  app,
  stack,
  target,
}) => {
  test.skip(target !== "vps", "reboots a real machine — runs only on a vps project");
  test.setTimeout(600_000); // a real cloud reboot + full stack recovery is slow (see rebootHost)

  await test.step("unlock, create a file, lock", async () => {
    const login = await app.open();
    const desktop = await login.signIn(ACCESS);
    stack.putFile(CANARY_FILE, CANARY_TEXT);
    await desktop.expectText(ICON_TOKEN);
    const panel = await desktop.openPanel();
    await panel.lock();
    await stack.expectLocked();
  });

  await test.step("reboot the whole machine", async () => {
    await stack.rebootHost(); // sudo reboot; waits for SSH + Docker + ops to reconcile
  });

  await test.step("it comes back locked — not reachable without the password", async () => {
    await stack.expectLocked();
    const login = await app.open();
    await login.expectShown(); // the old session did not survive the reboot
  });

  await test.step("unlock again → the file is still there (data survived)", async () => {
    const login = await app.open();
    const desktop = await login.signIn(ACCESS);
    await desktop.expectPainted();
    expect(
      stack.exec(stack.desktopContainer, "ls -A /config/Desktop"),
      "your file must survive a reboot",
    ).toContain(CANARY_FILE);
  });
});
