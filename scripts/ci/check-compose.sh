#!/bin/sh
# CI/local check: both streamer overlays merge and parse cleanly.
# This is the compose half of `npm test`. It starts NOTHING — `config -q` only
# interpolates and validates the merged docker-compose. The five vars below are
# normally written to .env by the setup CLI; here we feed harmless dummy values so the
# files parse (they're plain scalars, so the actual values don't matter for a syntax check).
set -eu
cd "$(dirname "$0")/../.."

export DATA_HOST_DIR=/tmp/elsedesk-ci
export RDP_PASSWORD=ci-dummy
export STREAMER_UPSTREAM=elsedesk-desktop:3389
export DESKTOP_IMAGE=alpine:3
export DESKTOP_NETWORKS=app

for overlay in guacamole selkies; do
  echo "[check-compose] docker-compose.yml + infra/compose/${overlay}.yml"
  docker compose -f docker-compose.yml -f "infra/compose/${overlay}.yml" config -q
done
echo "[check-compose] both overlays OK"
