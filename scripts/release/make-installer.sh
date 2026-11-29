#!/bin/sh
# Build a SELF-CONTAINED installer: one shell script that carries the whole ElseDesk
# source inside it (as a base64 tarball) and, when run on a fresh box, unpacks it and
# runs bootstrap.sh. No git, no SSH keys, no repo access needed — only curl + tar + base64
# (present on essentially every Linux box).
#
# Why self-contained: the target box needs only curl + tar — no git, no tokens, no
# accounts. It bundles only tracked source (via `git ls-files`) — so no node_modules,
# no build output, and never the .env (all gitignored). No secrets are baked in.
#
# Usage:   sh scripts/release/make-installer.sh [output-path]
# Publish: don't upload it by hand — the release workflow builds and publishes it
#          (docs/dev/release.md).
set -eu
cd "$(dirname "$0")/../.."

OUT="${1:-./elsedesk-install.sh}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Only the files needed to BUILD + RUN. Start from tracked files (git ls-files already
# excludes node_modules / dist / .env), then drop docs, tests, CI and dev-only bits.
# Kept on purpose: .dockerignore (the image build uses it) and bootstrap.sh.
git ls-files \
  | grep -vE '^(docs|test|scripts|\.github)/' \
  | grep -vE '^(CLAUDE\.md|README\.md|ROADMAP\.md|SECURITY\.md|\.tool-versions|\.gitignore)$' \
  > "$TMP/files.txt"
# POSIX sh has no pipefail, so a failed `git ls-files` above would pass silently. This
# check is stronger anyway: stop if the list came out empty for ANY reason.
[ -s "$TMP/files.txt" ] || { echo "error: no tracked files found — run from a git checkout" >&2; exit 1; }
# --no-xattrs: macOS tar otherwise records a com.apple.provenance xattr as a
# LIBARCHIVE.xattr.* header, which makes GNU tar on the target box print a scary
# "Ignoring unknown extended header keyword" warning per file. We carry no xattrs.
tar --no-xattrs -czf "$TMP/payload.tar.gz" -T "$TMP/files.txt"

# The installer prologue (runs on the target box). Extracts everything after the marker.
cat > "$OUT" <<'PROLOGUE'
#!/bin/sh
# ElseDesk self-contained installer. Run it like:
#   curl -fsSL <installer-url> -o elsedesk-install.sh && sudo sh elsedesk-install.sh
# (Download first, don't pipe into sh — the password prompts need your terminal.)
set -eu
if [ ! -f "$0" ]; then
  echo "Please download this installer to a file first, then run it:" >&2
  echo "  curl -fsSL <url> -o elsedesk-install.sh && sudo sh elsedesk-install.sh" >&2
  exit 1
fi
DIR="${ELSEDESK_DIR:-/opt/elsedesk}"
echo "[elsedesk] unpacking to $DIR"
mkdir -p "$DIR"
START=$(awk '/^__ELSEDESK_ARCHIVE__$/{print NR+1; exit}' "$0")
tail -n +"$START" "$0" | base64 -d | tar xzf - -C "$DIR"
if [ "${ELSEDESK_EXTRACT_ONLY:-0}" = "1" ]; then
  echo "[elsedesk] extracted (ELSEDESK_EXTRACT_ONLY=1) — not running bootstrap."
  exit 0
fi
cd "$DIR"
exec sh bootstrap.sh
PROLOGUE

echo "__ELSEDESK_ARCHIVE__" >> "$OUT"
base64 < "$TMP/payload.tar.gz" >> "$OUT"

SIZE=$(wc -c < "$OUT" | tr -d ' ')
echo "wrote $OUT ($((SIZE / 1024)) KB, $(wc -l < "$TMP/files.txt" | tr -d ' ') source files)"
