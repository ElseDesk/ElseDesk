#!/bin/sh
# Local DEV helper: build + configure + run the whole stack on your own machine
# (Docker Desktop on mac, or a Linux dev box). For a real server, use bootstrap.sh.
#
#   sh scripts/dev/dev-up.sh                 # Guacamole (the default streamer)
#   STREAMER=selkies sh scripts/dev/dev-up.sh
#
# It asks for the two passwords (access + duress), brings the stack up on
# http://localhost:8088, and prints how to see it. Re-run any time; `dev-down.sh` tears down.
#
# Parallel stacks: ELSEDESK_STACK names this stack (default "elsedesk"). A second stack runs
# beside the first with its own project/networks/volumes/container, its own data dir, and
# its own env file + ports — this is how the e2e tests get a throwaway stack without
# touching your dev one. With ELSEDESK_STACK unset everything resolves to today's names.
#   ELSEDESK_STACK=elsedesk-test HTTP_PORT=8090 HTTPS_PORT=8453 sh scripts/dev/dev-up.sh
set -eu
cd "$(dirname "$0")/../.."

# Silence Docker Desktop's "What's next" / Gordon tips — they fire on any non-zero exit
# (e.g. a Ctrl+C abort of setup) and just confuse our users.
export DOCKER_CLI_HINTS=false

# --- stack identity (see the header) ---
ELSEDESK_STACK="${ELSEDESK_STACK:-elsedesk}"
export ELSEDESK_STACK
# Each stack writes its OWN env file, so two stacks never clobber each other's config. The
# default stack keeps the plain ".env" it always used.
if [ "$ELSEDESK_STACK" = elsedesk ]; then ENV_FILE="${ENV_FILE:-.env}"; else ENV_FILE="${ENV_FILE:-.env.$ELSEDESK_STACK}"; fi
export ENV_FILE

STREAMER="${STREAMER:-guacamole}"
export STREAMER
export COMPOSE_FILE="docker-compose.yml:infra/compose/${STREAMER}.yml"
# A VM-internal path (not a shared mac folder) so gocryptfs mount propagation works locally.
# Per-stack so parallel stacks never share an encrypted volume. Default = the old path.
export DATA_HOST_DIR="${DATA_HOST_DIR:-/var/lib/${ELSEDESK_STACK}-data}"
# Create it before compose binds it — a long-form bind won't auto-create the source. It's a host/VM
# path under /var/lib (root-owned) and this script runs unprivileged, so make it from inside pid 1's
# mount namespace (the real host, or the Docker Desktop VM) — the same trick dev-down.sh wipes it
# with. Docker Desktop auto-creates the path already; a bare Linux host (e.g. CI) does not.
docker run --rm --privileged --pid=host alpine:3.22 nsenter -t 1 -m -- mkdir -p "$DATA_HOST_DIR"
export LOCAL=1

# A re-run RECREATES from scratch (like dev-down + dev-up). If the box was set up before,
# stop the running stack FIRST — using the streamer it was last set up with (from the env
# file), so teardown never mismatches the overlay — so we always pick up code/image/streamer
# changes and never leave a stale container (a mismatched desktop shows as a 502). We KEEP
# the data + creds volumes: `down` without `-v`, and the data dir is never touched. The
# password rule is then enforced by setup's guard: same password → your data is back; a
# different password is refused, loud and clear.
if [ -f "$ENV_FILE" ]; then
  OLD_STREAMER="$(sed -n 's/^STREAMER=//p' "$ENV_FILE")"
  echo "[dev-up] recreating: stopping the running stack (was: ${OLD_STREAMER:-guacamole})…"
  docker rm -f "${ELSEDESK_STACK}-desktop" >/dev/null 2>&1 || true
  COMPOSE_FILE="docker-compose.yml:infra/compose/${OLD_STREAMER:-guacamole}.yml" \
    docker compose --env-file "$ENV_FILE" down --remove-orphans >/dev/null 2>&1 || true
fi

# Setup runs FIRST and writes the env file — docker compose build needs those vars (e.g.
# RDP_PASSWORD) to interpolate, so it must come before the compose build. The CLI image
# is a plain docker build (no compose interpolation), so it's fine to build now.
echo "[dev-up] building the setup tool…"
docker build -q -t elsedesk-cli -f packages/cli/Dockerfile . >/dev/null

echo "[dev-up] configuring (you'll be asked for two passwords)…"
docker volume create "${ELSEDESK_STACK}_state" >/dev/null
# Allocate a TTY only when we have one (so the script also works with piped input).
TTY_FLAG="-i"; [ -t 0 ] && TTY_FLAG="-it"
docker run --rm $TTY_FLAG \
  -e STREAMER -e LOCAL -e DATA_HOST_DIR -e ELSEDESK_STACK -e ENV_FILE -e HTTP_PORT -e HTTPS_PORT \
  -e REPO_DIR=/repo -e STATE_DIR=/state \
  -v "$PWD":/repo -v "${ELSEDESK_STACK}_state":/state \
  elsedesk-cli setup
# setup ran as root, so .env.<stack> lands root-owned. On a non-root host (e.g. CI) you then can't
# read your own .env — chown it back to you via a throwaway root container. (No-op on Docker Desktop.)
docker run --rm -v "$PWD":/repo alpine:3.22 chown "$(id -u):$(id -g)" "/repo/$ENV_FILE"

echo "[dev-up] building images (streamer: $STREAMER)…"
docker compose --env-file "$ENV_FILE" build
docker compose --env-file "$ENV_FILE" --profile build build desktop   # the desktop image ops runs

echo "[dev-up] starting the stack…"
docker compose --env-file "$ENV_FILE" up -d

# The login URL depends on the entrance you chose at setup: /login normally, or
# /<word>/login with a decoy. Setup wrote it to SITE_URL; the panel is the same base + /panel.
LOGIN_URL="$(sed -n 's/^SITE_URL=//p' "$ENV_FILE")"
LOGIN_URL="${LOGIN_URL:-http://localhost:8088/login}"
PANEL_URL="${LOGIN_URL%/login}/panel"
cat <<EOF

[dev-up] Up (stack: $ELSEDESK_STACK). Open:  $LOGIN_URL
  - enter your ACCESS password to reach the desktop
  - the control panel is at $PANEL_URL
  - if you set a hidden entrance, every other path just shows a blank page
  - to see the DURESS wipe: open a private window and log in with the DURESS password
    (your data is destroyed and an empty desktop appears; the access password stops working)

Logs:      docker compose --env-file $ENV_FILE logs -f ops
Tear down: ELSEDESK_STACK=$ELSEDESK_STACK sh scripts/dev/dev-down.sh
EOF
