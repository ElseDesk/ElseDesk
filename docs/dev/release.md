# Releases

You push a version tag; CI builds and publishes the release.

## Version numbers

- `0.x` until the security audit: `v0.1.0`, `v0.2.0`, … `0.x` means "not stable yet — anything can change". `v1.0.0` means audited.
- **Middle number** for new features, or changes that may break an existing install. **Last number** for a small fix.
- Plain `vX.Y.Z` tags only. The workflow refuses anything else.
- Never reuse a number. A broken release is fixed by the next one.
- The version lives only in the git tag. Our `package.json` files have no `version` field, on purpose.

## How to release

```sh
git fetch origin
git tag -a v0.2.0 -m "v0.2.0" origin/main
git push origin v0.2.0
```

Then watch **Actions → release**. Green means published. If the release breaks existing installs, say so on the first line of its notes (notes stay editable; files don't).

## What the workflow does

`release.yml` runs `npm test`, then `scripts/release/publish.sh`, which:

1. Checks the tag is `vX.Y.Z` and on `main`, and that no tracked file was changed — so the installer is exactly the reviewed code.
2. Builds `elsedesk-install.sh` and its checksum file, `SHA256SUMS`.
3. Publishes the release. The notes list the PRs merged since the last one.

Try it without publishing: `DRY_RUN=1 sh scripts/release/publish.sh v0.2.0` (the tag must exist locally and be checked out).

## Why every release is "latest"

The install command downloads `/releases/latest/download/elsedesk-install.sh`. GitHub's `latest` skips pre-releases, so we never tick "pre-release". The "not stable yet" warning is the `0.x` number and the README's Alpha banner.

The GitHub settings this relies on (tag ruleset, immutable releases): [repo-setup.md](repo-setup.md) §4.
