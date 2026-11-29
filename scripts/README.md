# scripts/

Helper shell scripts, split by **when** you run them. Each script `cd`s to the repo root first, so run it from anywhere.

- **`dev/`** — run the stack on your own machine. `dev-up.sh` builds + starts it (asks for the two passwords), `dev-down.sh` tears it down (`--wipe` also deletes the data), `dev-gate.sh` runs just the gate against a fake status for quick UI work.
- **`ci/`** — **these two _are_ `npm test`**, not extras: `check-compose.sh` (both streamer overlays merge and parse) and `lint-sh.sh` (shellcheck the product shell). See [`docs/dev/ci.md`](../docs/dev/ci.md).
- **`release/`** — build + ship + verify-on-a-real-box: `make-installer.sh` (bundle the source into one self-extracting installer), `publish.sh` (publish a release of the newest commit on `main` — run by `release.yml`), `e2e-vps.sh` (spin up a throwaway VPS, install for real, run the e2e suite, delete it), and `e2e-vps-reap.sh` (the orphan reaper — terminate a leaked e2e box; the backstop for a hard-killed CI runner, run as the weekly VPS run's **cleanup** job in `weekly.yml`).

The everyday build/install path is not here — it's root `bootstrap.sh` (real box) and `docker-compose.yml`.
