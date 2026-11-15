// The test "language": a scenario gets `app` (the box in the browser) and `stack` (the infra side:
// the docker/crypto truths the pixels can't show). Import `test` and `expect` from here.
//
// Lifecycle: `stack` is WORKER-scoped — built once per project (Stack.up), torn down at the end.
// Each spec then resets it to a clean baseline in its own `beforeAll` (stack.reset(entrance)),
// which is the SAME cheap reset local and vps — no per-file rebuild.
//
// Each project sets two typed attributes — `streamer` and `target` — in its `use` block; most
// tests never touch them. `baseURL` is DERIVED from the target (local → localhost:PORT; vps → the
// box's sslip URL). Layers: specs → pages/ (app + login/desktop/panel) → infra (stack, screen).
//
// Cross-cutting teardown (container logs on failure; freeing the OCR worker) lives in AUTO FIXTURES,
// NOT top-level test.afterEach/afterAll. A hook declared at the top level of this imported module is
// registered against only the FIRST spec file that imports it (the module body runs once, cached),
// so it silently skips every other spec — which is exactly why the log capture once attached nothing
// for a spec other than the first on CI. An `auto` fixture runs for every test in every spec.

import { test as base, expect } from "@playwright/test";
import { App } from "./pages/app.js";
import { Stack } from "./stack.js";
import { Screen } from "./screen.js";
import { baseUrlFor, gateBase, DECOY_WORD, type E2EOptions } from "./config.js";

export const test = base.extend<
  { app: App; containerLogsOnFailure: void },
  E2EOptions & { stack: Stack; ocrWorker: void }
>({
  // Per-project attributes (set in each project's `use`), worker-scoped with sane defaults.
  streamer: ["guacamole", { option: true, scope: "worker" }],
  target: ["local", { option: true, scope: "worker" }],
  // Decoy ON by default (matches the shipped product). The one no-decoy spec opts out with
  // `test.use({ entrance: "off" })`; the vps projects set "off" too (decoy-on-vps is roadmap).
  entrance: [DECOY_WORD, { option: true, scope: "worker" }],

  // Derived, not passed: the browser's base URL follows from the target.
  baseURL: async ({ target }, use) => {
    await use(baseUrlFor(target));
  },

  // Built ONCE per project (worker), reset per spec, torn down at the end.
  stack: [
    async ({ streamer, target }, use) => {
      const s = await Stack.up(streamer, target);
      await use(s);
      await s.down();
    },
    { scope: "worker" },
  ],

  // The root page object — the box in the browser; a journey reaches the rest through it. Its base
  // path follows the entrance (decoy word → /<word>; "off" → ""), so open/panel/lock go to the
  // right place; the desktop always owns "/".
  app: async ({ page, streamer, entrance }, use) => {
    await use(new App(page, streamer, gateBase(entrance)));
  },

  // On a FAILED test, attach every stack container's logs to the report. So when the pixels look
  // wrong (a black desktop, a missing panel), a human can read WHY straight from the container's own
  // output — no re-run needed. Plus a snapshot of the box state (Stack.collectState). Only on
  // failure, so passing runs stay small. See README "Human review". `auto` so it runs for EVERY
  // spec (a top-level test.afterEach would bind to one file).
  containerLogsOnFailure: [
    async ({ stack }, use) => {
      await use();
      const info = test.info();
      if (info.status === info.expectedStatus) return;
      for (const { name, log } of stack.collectLogs())
        if (log)
          await info.attach(`container-${name}.log`, { body: log, contentType: "text/plain" });
      for (const { name, body } of stack.collectState())
        if (body) await info.attach(name, { body, contentType: "text/plain" });
    },
    { auto: true },
  ],

  // Free the OCR worker once, at the end of the worker. Worker-scoped `auto` fixture — again so it
  // runs for every project, not just the first spec file that imports this module.
  ocrWorker: [
    // eslint-disable-next-line no-empty-pattern -- a worker fixture with no fixture dependencies
    async ({}, use) => {
      await use();
      await Screen.dispose();
    },
    { scope: "worker", auto: true },
  ],
});

export { expect };
