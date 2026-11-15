# Developer guide

For people building on or reviewing ElseDesk. You don't need this to *use* it — that's the [user guide](../guide/README.md).

The design is the source of truth: **[requirements.md](../requirements.md)** (the WHAT — every feature and its test) and **[architecture.md](../architecture.md)** (the HOW, and the why of each choice). Read those first.

## Where the code lives

| Path | What |
|---|---|
| `packages/shared/` | mailbox protocol, password hashing, credential store (TypeScript) |
| `packages/gate/` | the web-facing login + panel. Powerless — can only drop mailbox files. |
| `packages/ops/` | privileged (crypto + the Docker socket), no network. Unlock / duress-wipe / reboot. |
| `packages/cli/` | the interactive setup tool |
| `infra/` | deploy plumbing: `caddy/` (the front door), `compose/` (the streamer overlays), `mount-init/` (the shared-mount one-shot) |
| `streamers/` | the swappable streamer modules: `guacamole/{web,desktop}` (the web app + our auth extension + the desktop image) and `selkies/` |
| `bootstrap.sh`, `docker-compose.yml` | the two entry points: one-command setup and the chassis |
| `scripts/` | helper scripts by lifecycle: `dev/`, `ci/` (these are the `npm test` gate), `release/` — see `scripts/README.md` |
| `docs/` | requirements, architecture, the user guide, design records (`docs/design/`), and these dev notes |

## Run it locally

On your own machine (localhost, no TLS — works on Docker Desktop):

```sh
sh scripts/dev/dev-up.sh                    # Guacamole (default); asks for the two passwords
STREAMER=selkies sh scripts/dev/dev-up.sh   # or Selkies
```

Open the address it prints and enter the access password. The bare address shows a blank page (the decoy front is on by default); the panel is at that address + `/panel`. Tear down with `sh scripts/dev/dev-down.sh` (add `--wipe` to delete the data too). On a box that already has the repo you can run the real build directly: `sudo sh bootstrap.sh`.

## The self-contained installer

`sh scripts/release/make-installer.sh` bundles the tracked source into one `elsedesk-install.sh` (no `node_modules`, no `.env`, no secrets) that self-extracts and runs `bootstrap.sh` — needs only `curl` + `tar` on the target box. It ships as a release asset, with a SHA-256 checksum.

## Tests, and what blocks a merge

- **`npm test`** is the merge gate: types + lint + format + unit tests + compose + shell. It's the exact command CI runs — run it before you push. What each check is and how CI wires it: [ci.md](ci.md).
- **End-to-end** (real browser, both streamers) runs as its own CI job — per PR locally, weekly against a real VPS:
  - [e2e.md](e2e.md) — what the suite covers and how it runs.
  - [e2e-requirements-coverage.md](e2e-requirements-coverage.md) — which requirement each test covers.

`main` is protected: every change goes through a PR that must be green and reviewed. Bugs → GitHub Issues; security vulnerabilities → private reporting (see [`SECURITY.md`](../../SECURITY.md)).
