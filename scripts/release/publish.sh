#!/bin/sh
# Publish one release: check the tag, build the installer from exactly that commit, write its
# checksum, and create the GitHub release. Run by .github/workflows/release.yml on a tag push.
# See docs/dev/release.md.
#
# Usage:   sh scripts/release/publish.sh vX.Y.Z            (in CI; needs gh + GH_TOKEN)
# Try it:  DRY_RUN=1 sh scripts/release/publish.sh vX.Y.Z  (all checks + the build, no publish)
set -eu
cd "$(dirname "$0")/../.."

TAG="${1:?usage: sh scripts/release/publish.sh vX.Y.Z}"
DRY_RUN="${DRY_RUN:-0}"
fail() { echo "error: $*" >&2; exit 1; }

# Publish from CI only, never from a laptop (a speed bump, not a lock).
if [ "$DRY_RUN" != "1" ] && [ "${GITHUB_ACTIONS:-}" != "true" ]; then
  fail "releases are published by CI — push the tag instead (or set DRY_RUN=1)"
fi

# The tag: plain vX.Y.Z, on main, and the commit checked out here.
printf '%s\n' "$TAG" | grep -Exq 'v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)' \
  || fail "'$TAG' is not a release tag — use vX.Y.Z, like v0.2.0"
COMMIT="$(git rev-parse --verify --quiet "refs/tags/$TAG^{commit}")" || fail "tag $TAG not found"
git merge-base --is-ancestor "$COMMIT" origin/main || fail "$TAG ($COMMIT) is not on main"
[ "$(git rev-parse HEAD)" = "$COMMIT" ] || fail "checked-out commit is not $TAG ($COMMIT)"

# make-installer.sh reads file contents from disk, so a modified file would ship unreviewed code.
git diff --quiet HEAD -- || fail "tracked files differ from $TAG — refusing to build"

OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
sh scripts/release/make-installer.sh "$OUT/elsedesk-install.sh"
(cd "$OUT" && sha256sum elsedesk-install.sh > SHA256SUMS)
cat "$OUT/SHA256SUMS"

if [ "$DRY_RUN" = "1" ]; then
  echo "[publish] DRY_RUN=1: all checks passed, $TAG not published"
  exit 0
fi

# Not a pre-release, so it becomes "latest": what the install command downloads. With files
# attached, gh creates a draft, uploads, then publishes (the order immutable releases need).
gh release create "$TAG" "$OUT/elsedesk-install.sh" "$OUT/SHA256SUMS" --verify-tag --generate-notes
echo "[publish] $TAG published"
