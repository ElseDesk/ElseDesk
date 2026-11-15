#!/bin/sh
# Tear down the local DEV stack from dev-up.sh. Add --wipe to also delete the encrypted data.
#
# Same ELSEDESK_STACK story as dev-up.sh: tear down a specific stack with
#   ELSEDESK_STACK=elsedesk-test sh scripts/dev/dev-down.sh [--wipe]
# Unset = the default stack, exactly as before.
set -eu
cd "$(dirname "$0")/../.."
export DOCKER_CLI_HINTS=false  # silence Docker Desktop's "What's next" tips (see dev-up.sh)

ELSEDESK_STACK="${ELSEDESK_STACK:-elsedesk}"
export ELSEDESK_STACK
if [ "$ELSEDESK_STACK" = elsedesk ]; then ENV_FILE="${ENV_FILE:-.env}"; else ENV_FILE="${ENV_FILE:-.env.$ELSEDESK_STACK}"; fi

# Use the streamer this box was set up with — setup wrote it to the env file. Defaulting to
# guacamole would load the wrong overlay for a selkies box (which has no RDP_PASSWORD),
# and `docker compose down` would fail to interpolate and never tear the stack down.
STREAMER="${STREAMER:-$(grep -E '^STREAMER=' "$ENV_FILE" 2>/dev/null | cut -d= -f2-)}"
export COMPOSE_FILE="docker-compose.yml:infra/compose/${STREAMER:-guacamole}.yml"
export DATA_HOST_DIR="${DATA_HOST_DIR:-/var/lib/${ELSEDESK_STACK}-data}"

# Pass the env file only if it exists; ELSEDESK_STACK is exported, so name interpolation works
# either way (a never-configured stack has no env file but still tears down cleanly).
ENVFILE_ARG=""; [ -f "$ENV_FILE" ] && ENVFILE_ARG="--env-file $ENV_FILE"

docker rm -f "${ELSEDESK_STACK}-desktop" >/dev/null 2>&1 || true
docker compose $ENVFILE_ARG down -v --remove-orphans || true
docker network rm "${ELSEDESK_STACK}-egress" >/dev/null 2>&1 || true
docker volume rm "${ELSEDESK_STACK}_state" >/dev/null 2>&1 || true

if [ "${1:-}" = "--wipe" ]; then
  echo "[dev-down] wiping encrypted data at $DATA_HOST_DIR"
  # compose down above already stopped ops, so the gocryptfs FUSE mount is gone. Clear the
  # cipher/plain CONTENTS (not the parent, which may be a bind mountpoint that rm can't
  # remove) so a re-run starts from a genuinely empty, un-keyed volume.
  docker run --rm --privileged --pid=host alpine:3.22 nsenter -t 1 -m -- sh -c "
    fusermount -u '$DATA_HOST_DIR/plain' 2>/dev/null || umount '$DATA_HOST_DIR/plain' 2>/dev/null || true
    rm -rf '$DATA_HOST_DIR/cipher' '$DATA_HOST_DIR/plain'
    ls -A '$DATA_HOST_DIR' 2>/dev/null | grep -q . && echo '[dev-down] WARN: data dir not empty' || echo '[dev-down] data cleared'
  " || true
fi
echo "[dev-down] done (stack: $ELSEDESK_STACK)."
