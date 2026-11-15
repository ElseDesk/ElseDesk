// No decoy — the opt-out case (GATE_BASE=""). The rest of the suite runs decoy-ON (the shipped
// default); this one special spec installs with the entrance OFF and checks the gate then serves
// normally at /login — no hidden 404s. It gets its own stack (a different install) via test.use.

import { test } from "../lib/fixtures.js";
import { ACCESS } from "../lib/config.js";

test.use({ entrance: "off" }); // this file's stack installs with NO decoy → gate at /login

test.beforeAll(async ({ stack, entrance }) => {
  await stack.reset(entrance);
});

test("with no decoy the gate serves at /login and reaches the desktop", async ({ app }) => {
  await test.step("the plain /login serves the sign-in (not a blank 404)", async () => {
    const login = await app.open(); // base is "" → opens "/", which redirects to /login
    await login.expectShown();
  });

  await test.step("signing in reaches the desktop", async () => {
    const login = await app.open();
    const desktop = await login.signIn(ACCESS);
    await desktop.expectPainted();
  });
});
