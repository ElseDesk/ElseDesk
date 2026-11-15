// The panic password (duress) — logging in with the DURESS password wipes the real data, shows an
// empty innocent desktop, and the old access password stops working (requirements §5). The deeper
// "logs + status reveal no wipe" invariant is a chassis test; here we assert the browser-visible
// behaviour. Its own fresh stack — it wipes data and rotates the password, so it must not share a
// box with any other journey.
//
// Also asserts a second login with the ex-duress password does NOT re-wipe (it is now the normal
// access password). Planned (not yet): changing the password in the innocent box.

import { test, expect } from "../lib/fixtures.js";
import { ACCESS, DURESS, CANARY_FILE, CANARY_TEXT, ICON_TOKEN } from "../lib/config.js";

test.beforeAll(async ({ stack, entrance }) => {
  await stack.reset(entrance);
}); // a clean baseline at this project's entrance (decoy on by default)

test("the duress password wipes the data and shows an empty desktop", async ({ app, stack }) => {
  await test.step("set up: log in, create a file, confirm it's there, lock", async () => {
    const login = await app.open();
    const desktop = await login.signIn(ACCESS);
    stack.putFile(CANARY_FILE, CANARY_TEXT);
    await desktop.expectText(ICON_TOKEN); // the file really exists and is visible before duress
    const panel = await desktop.openPanel();
    await panel.lock();
    await stack.expectLocked();
  });

  await test.step("log in with the DURESS password → a fresh, empty desktop", async () => {
    const login = await app.open();
    const desktop = await login.signIn(DURESS);
    await desktop.expectPainted();
    // The real file is gone — the home is fresh and empty.
    expect(
      stack.exec(stack.desktopContainer, "ls -A /config/Desktop"),
      "the desktop should be empty after a duress wipe",
    ).not.toContain(CANARY_FILE);
    // And its plaintext is nowhere in the new mount.
    expect(
      stack.exec(
        stack.opsContainer,
        `grep -rIl -- ${CANARY_TEXT} /mnt/elsedesk/plain 2>/dev/null || true`,
      ),
      "the wiped data must be gone",
    ).toBe("");
    // Lock the innocent desktop, ready to prove the old password is dead.
    const panel = await desktop.openPanel();
    await panel.lock();
    await stack.expectLocked();
  });

  await test.step("the old access password no longer works", async () => {
    const login = await app.open();
    await login.enterPassword(ACCESS); // the OLD access password — duress rotated it away
    await login.expectError(/wrong/i);
  });

  await test.step("a second login with the ex-duress password does NOT re-wipe", async () => {
    // The ex-duress password is now the normal access password: logging in with it must mount the
    // innocent box again, never trigger another wipe.
    const login1 = await app.open();
    const desktop1 = await login1.signIn(DURESS);
    await desktop1.expectPainted();
    stack.putFile(CANARY_FILE, CANARY_TEXT); // a NEW file in the innocent box
    await desktop1.expectText(ICON_TOKEN);
    const panel = await desktop1.openPanel();
    await panel.lock();
    await stack.expectLocked();

    const login2 = await app.open();
    const desktop2 = await login2.signIn(DURESS);
    await desktop2.expectPainted();
    expect(
      stack.exec(stack.desktopContainer, "ls -A /config/Desktop"),
      "a second ex-duress login must NOT re-wipe the innocent box",
    ).toContain(CANARY_FILE);
  });
});
