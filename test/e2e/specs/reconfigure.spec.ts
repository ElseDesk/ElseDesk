// Reconfigure — changing the setup must never lose your data, and the hidden entrance must stay
// hidden. One continuous journey: the decoy hides the gate (local only — decoy-on-vps is a roadmap
// item), then the two setup changes a user actually does — re-running the installer and changing
// the password — each keep your data. Folds together what used to be three specs (reconfigure +
// rerun-keeps-data + change-password).
//
// Lifecycle (see SCENARIOS.md §2): one clean locked baseline (`beforeAll` reset). The steps run in
// order; the only state changes inside are ones a user causes (a re-run, a password change, a
// restart), each under test — no wipe inside the journey. Change-password rotates the access
// password, so it runs LAST.

import { test, expect } from "../lib/fixtures.js";
import { ACCESS, DECOY_WORD, CANARY_FILE, CANARY_TEXT, ICON_TOKEN } from "../lib/config.js";

const NEW_ACCESS = "new-access-pw-9K"; // ≥8 chars, different from the access + duress passwords

test.beforeAll(async ({ stack, entrance }) => {
  await stack.reset(entrance);
}); // one clean locked baseline at this project's entrance (decoy on locally, off on vps)

test("changing the setup keeps your data", async ({ app, stack, target, entrance }) => {
  await test.step("the decoy hides the gate behind a secret path", async () => {
    if (target === "vps") return; // decoy-on-vps is a roadmap item — the vps projects run no-decoy
    const login = await app.open(`/${DECOY_WORD}/login`);
    await login.expectShown(); // the secret path serves the login
    await app.expectBlank404("/login"); // the plain /login is hidden — a blank 404
    await app.expectBlank404("/"); // and so is the root — no redirect to a login
  });

  const desktop = await test.step("sign in and create a file", async () => {
    const login = await app.open(); // this project's entrance (secret path locally, /login on vps)
    const d = await login.signIn(ACCESS);
    stack.putFile(CANARY_FILE, CANARY_TEXT);
    await d.expectText(ICON_TOKEN); // the file is really there before we reconfigure
    return d;
  });

  await test.step("re-running the installer keeps your data", async () => {
    const panel = await desktop.openPanel();
    await panel.lock();
    await stack.expectLocked();
    await stack.rerunSetup(entrance); // same password, existing volumes — no wipe
    await stack.expectLocked(); // comes back locked, like any fresh boot
    const login = await app.open();
    await login.signIn(ACCESS);
    await desktop.expectPainted();
    expect(
      stack.exec(stack.desktopContainer, "ls -A /config/Desktop"),
      "your file must survive a re-run of the installer",
    ).toContain(CANARY_FILE);
  });

  await test.step("changing the password keeps your data — old dead, new works", async () => {
    const panel = await desktop.openPanel();
    await panel.changePassword(ACCESS, NEW_ACCESS);
    await stack.restart(); // deterministic way back to locked (independent of the session)
    await stack.expectLocked();

    const bad = await app.open();
    await bad.enterPassword(ACCESS); // the OLD access password — the change rotated it away
    await bad.expectError(/wrong/i);

    const login = await app.open();
    await login.signIn(NEW_ACCESS);
    await desktop.expectPainted();
    expect(
      stack.exec(stack.desktopContainer, "ls -A /config/Desktop"),
      "your file must survive a password change",
    ).toContain(CANARY_FILE);
  });
});
