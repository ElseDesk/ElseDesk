#!/bin/sh
# CI/local check: shellcheck the product shell scripts (the explicit list below).
# This is the shell half of `npm test`. shellcheck runs from a digest-pinned image so
# local == CI and the version can't drift (every dependency is attack surface).
#
# Gate level: --severity=warning (errors + warnings block). Today these scripts have only
# info-level notes, tracked as a separate cleanup; tighten to --severity=info once fixed.
set -eu
cd "$(dirname "$0")/../.."

# koalaman/shellcheck:v0.10.0
IMAGE="koalaman/shellcheck@sha256:2097951f02e735b613f4a34de20c40f937a6c8f18ecb170612c88c34517221fb"

echo "[lint-sh] shellcheck (severity=warning)…"
docker run --rm -v "$PWD:/mnt:ro" -w /mnt "$IMAGE" --severity=warning \
  bootstrap.sh scripts/dev/*.sh scripts/ci/*.sh scripts/release/*.sh infra/mount-init/*.sh streamers/guacamole/web/entrypoint.sh
echo "[lint-sh] OK"
