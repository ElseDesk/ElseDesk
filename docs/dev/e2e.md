# The e2e suite — how it works

Real-browser tests (Playwright + Chrome) against a real ElseDesk stack: the same installer, real HTTPS, real unlocks and wipes. The suite lives in `test/e2e/` — its [README](../../test/e2e/README.md) covers running and writing tests; [`SCENARIOS.md`](../../test/e2e/SCENARIOS.md) explains what is covered and why. This page is the map.

## What it tests

Four **journeys**, each a spec file that walks a realistic session:

- **daily** — log in, use the desktop, survive a service restart, and (on the VPS target) a real host reboot: the box comes back locked, the data intact.
- **duress** — the panic password: data destroyed, empty desktop, old password dead, no wipe signal anywhere.
- **reconfigure** — re-run setup, swap settings, change passwords; data survives everything it should survive.
- **no-decoy** — the plain `/login` layout (the decoy is on in all other journeys).

Each journey runs on **both streamers** (Guacamole, Selkies) and against **two targets**:

- **local** — the stack built on the runner (Docker), the fast, free path.
- **vps** — a real throwaway cloud box: put the real installer on it, install over SSH, real Let's Encrypt certificate, then run the journeys against it, then destroy the box. The installer is either built from the branch under test, or the latest release, downloaded from the README's URL.

The stack is reset (wipe + fresh setup) only **between** journeys; inside a journey the only state changes are the ones a user causes.

## When it runs

- **Every PR + every merge to main:** the local suite, both streamers (`ci.yml`, as a second job that runs only if the fast gate passed). See [`ci.md`](ci.md).
- **Weekly (Tuesday 03:00 UTC) + a manual Run button:** the VPS suite (`weekly.yml`) — slow and paid, so never per-PR. The throwaway box is cleaned up by a shell trap plus an independent reap job, so a killed runner can't leak a box.
  - The weekly run installs the **latest release** — the file users get.
  - The Run button **builds** the installer from the branch you pick (or you choose the release). Run it on `main` before every release ([`release.md`](release.md)).
  - The tests always come from the branch, so the weekly run assumes `main` and the latest release are close.
- **By hand:** `npm run test:e2e` (local; Docker required) or `STREAMER=guacamole npm run test:e2e:vps:ephemeral` (creates and destroys one real box; needs AWS credentials — see `test/e2e/README.md`). Add `E2E_INSTALLER=release` to install the latest release instead of building one.

Every run uploads an HTML report (videos + traces) as a CI artifact — `e2e-local-report` / `e2e-vps-report-<streamer>` — pass or fail.

## What it deliberately is not

- Not part of `npm test` (too slow); it gates as its own required PR check, skipped for docs-only PRs.
- Not a pixel-perfect screenshot diff — it asserts "a live desktop is painting and reacting", not exact pixels.
- Not the home of every check: fast logic lives in the unit tests (`test/*.test.mjs`); which requirement is verified where is mapped in [`e2e-requirements-coverage.md`](e2e-requirements-coverage.md).

Planned improvements live in the [roadmap](../../ROADMAP.md) ("Testing & CI").
