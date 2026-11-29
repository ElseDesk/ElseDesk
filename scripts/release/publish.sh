#!/bin/sh
# Publish a release of the newest commit on main: check the version and CI, build the installer,
# then create the tag and the release in one step. Run by .github/workflows/release.yml
# (Actions → release → Run workflow). See docs/dev/release.md.
#
# Usage:   VERSION=vX.Y.Z sh scripts/release/publish.sh            (in CI; needs gh + GH_TOKEN)
# Try it:  VERSION=vX.Y.Z DRY_RUN=1 sh scripts/release/publish.sh  (every check + the build, no
#          publish; run it from a checkout of main's newest commit)
set -eu
cd "$(dirname "$0")/../.."

VERSION="${VERSION:?set VERSION, like VERSION=v0.2.0}"
DRY_RUN="${DRY_RUN:-0}"
REPO="${GH_REPO:-ElseDesk/ElseDesk}"
fail() { echo "error: $*" >&2; exit 1; }

# Publish from CI only, never from a laptop (a speed bump, not a lock).
if [ "$DRY_RUN" != "1" ] && [ "${GITHUB_ACTIONS:-}" != "true" ]; then
  fail "releases are published by CI: Actions → release → Run workflow (or set DRY_RUN=1)"
fi

# 1. The version: plain vX.Y.Z, and not used yet. (A tag pushed by hand could point at any
#    commit, and the release would silently use it.)
printf '%s\n' "$VERSION" | grep -Exq 'v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)' \
  || fail "'$VERSION' is not a version — use vX.Y.Z, like v0.2.0"
EXISTING="$(git ls-remote --tags origin "refs/tags/$VERSION")"
[ -z "$EXISTING" ] || fail "$VERSION already exists — use the next number"

# 2. The commit: the newest on main (this also refuses a run started from another branch).
SHA="$(git rev-parse HEAD)"
MAIN="$(gh api "repos/$REPO/commits/main" --jq .sha)"
[ "$SHA" = "$MAIN" ] || fail "run this from main: $SHA is not main's newest commit ($MAIN)"

# 3. CI passed on that commit, in GitHub Actions: the fast gate, and e2e (skipped = a docs-only
#    change). These are the job names in ci.yml — rename a job there, and update them here.
CHECKS="$(gh api "repos/$REPO/commits/$SHA/check-runs?per_page=100" \
  --jq '.check_runs[] | select(.app.slug == "github-actions") | "\(.name)=\(.conclusion)"')"
if ! printf '%s\n' "$CHECKS" | grep -Fxq 'types · tests · lint=success' \
  || ! printf '%s\n' "$CHECKS" | grep -Fxq -e 'e2e → local=success' -e 'e2e → local=skipped'; then
  printf '%s\n' "$CHECKS" >&2
  fail "CI on main has not passed for $SHA (yet?) — wait for it to go green, then run again"
fi

# 4. Build the installer from this commit, and its checksum.
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
sh scripts/release/make-installer.sh "$OUT/elsedesk-install.sh"
(cd "$OUT" && sha256sum elsedesk-install.sh > SHA256SUMS)
cat "$OUT/SHA256SUMS"

if [ "$DRY_RUN" = "1" ]; then
  echo "[publish] DRY_RUN=1: all checks passed, $VERSION not published"
  exit 0
fi

# 5. Create the tag (on this commit) and the release in one step. Not a pre-release, so it
#    becomes "latest": what the install command downloads. With files attached, gh creates a
#    draft, uploads, then publishes (the order immutable releases need).
gh release create "$VERSION" "$OUT/elsedesk-install.sh" "$OUT/SHA256SUMS" --target "$SHA" --generate-notes
echo "[publish] $VERSION published"
