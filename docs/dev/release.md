# Releases

You start the release workflow with a version number; CI checks, builds and publishes the release of the newest commit on `main`.

## Version numbers

- `0.x` until the security audit: `v0.1.0`, `v0.2.0`, … `0.x` means "not stable yet — anything can change". `v1.0.0` means audited.
- **Middle number** for new features, or changes that may break an existing install. **Last number** for a small fix.
- Plain `vX.Y.Z` only. The workflow refuses anything else.
- Never reuse a number. A broken release is fixed by the next one.
- The version lives only in the git tag. Our `package.json` files have no `version` field, on purpose.

## How to release

1. Wait until CI on `main` is green for the newest commit (e2e included).
2. Run the e2e suite on a real server against that commit: **Actions → weekly → Run workflow**, branch `main`, installer `build`. Or from a terminal: `gh workflow run weekly.yml --ref main -f installer=build`. Wait until it's green. The release workflow doesn't check this run — it's on you.
3. **Actions → release → Run workflow**, keep the branch on `main`, and type the version, like `v0.2.0`. Or from a terminal: `gh workflow run release.yml -f version=v0.2.0`. Or ask Claude.
4. Green means published. If the release breaks existing installs, say so on the first line of its notes (notes stay editable; files don't).

## What the workflow does

`release.yml` runs `scripts/release/publish.sh`, which:

1. Checks the version: `vX.Y.Z`, and no tag with that name yet.
2. Checks the commit: it's the newest on `main`, and CI passed on it — `types · tests · lint`, and `e2e → local` (or e2e was skipped, for a docs-only change). If CI hasn't finished, the run stops; run it again later.
3. Builds `elsedesk-install.sh` and its checksum file, `SHA256SUMS`.
4. Creates the tag and the release in one step. The notes list the PRs merged since the last release.

If a check fails, nothing is created — no tag, no release.

The script finds CI's results by job name. Rename a job in `ci.yml`, and update `publish.sh` too — until then, releases stop (safely).

Try it without publishing, from a checkout of `main`'s newest commit: `VERSION=v0.2.0 DRY_RUN=1 sh scripts/release/publish.sh`.

## Why every release is "latest"

The install command downloads `/releases/latest/download/elsedesk-install.sh`. GitHub's `latest` skips pre-releases, so we never tick "pre-release". The "not stable yet" warning is the `0.x` number and the README's Alpha banner.

A published release can't change: the repo has immutable releases turned on ([repo-setup.md](repo-setup.md) §4).
