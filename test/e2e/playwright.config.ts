import { defineConfig, type ReporterDescription } from "@playwright/test";
import type { E2EOptions } from "./lib/config.js";

// Human-facing output: a live list, and the HTML report (videos + traces + snapshot diffs) a person
// opens with `npx playwright show-report`. In CI, ALSO the `github` reporter, which annotates each
// failing test right on the PR / run page — so a human sees what broke without downloading anything.
const reporter: ReporterDescription[] = [
  ["list"],
  ["html", { outputFolder: "../../playwright-report", open: "never" }],
];
if (process.env.CI) reporter.unshift(["github"]);

// The test matrix is {local, vps} × {guacamole, selkies} — one project per cell. Each project sets
// two typed attributes, `streamer` and `target`; tests read those (not the project name). A LOCAL
// project runs an isolated dev-up stack over plain HTTP; a VPS project runs the real installer over
// real HTTPS (the box's coordinates come from E2E_VPS_* env; the URL is derived from the IP).
//
// The vps projects only EXIST when a VPS host is set — so a plain run (locally or in GHA) is
// local-only by default, and nobody accidentally hits a real, paid box. The ephemeral script
// (scripts/e2e-vps.sh) sets E2E_VPS_HOST to the box it creates; a manual VPS run sets it too.
const vpsProjects = process.env.E2E_VPS_HOST
  ? [
      // decoy-on-vps is a roadmap item, so vps installs no-decoy for now (entrance "off").
      {
        name: "vps-guacamole",
        use: { streamer: "guacamole" as const, target: "vps" as const, entrance: "off" },
      },
      {
        name: "vps-selkies",
        use: { streamer: "selkies" as const, target: "vps" as const, entrance: "off" },
      },
    ]
  : [];

export default defineConfig<E2EOptions>({
  testDir: "./specs",
  fullyParallel: false, // one isolated stack at a time
  workers: 1,
  timeout: 300_000, // a scenario builds/resets a stack + a first unlock (the desktop image)
  expect: { timeout: 30_000 }, // pixel assertions poll up to here while the frame paints
  reporter,
  outputDir: "../../test-results",
  // Snapshot baselines: one per STREAMER (not per project) — the desktop pixels come from the
  // Linux container, so they're identical local or on a VPS. The caller names them "…-<streamer>".
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{ext}",
  use: {
    channel: "chrome", // the system Chrome — no bundled browser download
    headless: true,
    viewport: { width: 1600, height: 1000 },
    // Artifacts for humans: a screenshot per test + a full trace to scrub after a run.
    screenshot: "on",
    trace: "on",
    video: "on", // record the browser — including the streamed desktop canvas — so a human can watch
    actionTimeout: 30_000,
    // baseURL is NOT set here — it's derived from `target` in a fixture (lib/fixtures.ts).
  },
  projects: [
    { name: "local-guacamole", use: { streamer: "guacamole", target: "local" } },
    { name: "local-selkies", use: { streamer: "selkies", target: "local" } },
    ...vpsProjects,
  ],
});
