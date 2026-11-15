#!/bin/sh
# ElseDesk bootstrap — the one command on a fresh box.
#
# It does only the HOST-level things, then hands off to our code:
#   1. install Docker if missing
#   2. host-freeze protection: figure the desktop memory cap; add a systemd watchdog
#   3. warn about swap (a plaintext leak path) and offer to disable it
#   4. build the images and run the setup CLI (asks for the two passwords), then `up`
#
# Usage (on the box):   sudo sh bootstrap.sh
# Options via env:      STREAMER=guacamole|selkies  DOMAIN=example.com  LOCAL=1
set -eu

log() { printf '\033[36m[elsedesk]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[elsedesk]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[elsedesk] error:\033[0m %s\n' "$*" >&2; exit 1; }

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$REPO_DIR"

# --- 0. host must support FUSE (for the encrypted volume) ---
# Cheap shared-kernel "container" VPS (OpenVZ/Virtuozzo/LXC) usually can't do this; any
# normal virtual machine can. Fail fast + clear, before we install or ask anything.
if [ ! -e /dev/fuse ]; then
  die "No /dev/fuse on this server — the encrypted volume needs FUSE. This is almost always a
  shared-kernel \"container\" VPS (OpenVZ/Virtuozzo/LXC); any ordinary VPS works. Nothing was
  installed or changed here."
fi
VIRT="$(systemd-detect-virt 2>/dev/null || echo unknown)"
case "$VIRT" in
  openvz | lxc | lxc-libvirt)
    warn "Detected '$VIRT' virtualization — a shared-kernel container, not a virtual machine.
  FUSE and privileged mounts often fail here. An ordinary VPS is recommended." ;;
esac

# --- 0b. OS note ---
# We test on Ubuntu LTS. Other Linux may work — the real check is the capability
# self-test just before the stack starts (§4b) — but we say plainly what is verified.
OS_ID=""; OS_VER=""; OS_NAME="unknown"
if [ -r /etc/os-release ]; then
  OS_ID="$(. /etc/os-release 2>/dev/null && printf '%s' "${ID:-}")"
  OS_VER="$(. /etc/os-release 2>/dev/null && printf '%s' "${VERSION_ID:-}")"
  OS_NAME="$(. /etc/os-release 2>/dev/null && printf '%s' "${PRETTY_NAME:-}")"
fi
log "host OS: ${OS_NAME:-unknown}"
case "$OS_ID:$OS_VER" in
  ubuntu:22.04 | ubuntu:24.04) : ;; # tested targets
  *) warn "Tested on Ubuntu 22.04 / 24.04 LTS. '${OS_NAME:-this OS}' is not one of those — it may work (the self-test below checks the critical part), but you're in less-tested territory." ;;
esac

# --- 1. Docker (+ the compose v2 plugin) ---
if ! command -v docker >/dev/null 2>&1; then
  log "installing Docker…"
  curl -fsSL https://get.docker.com | sh
fi
# Docker may be present but the compose v2 plugin missing (e.g. an old distro package).
if ! docker compose version >/dev/null 2>&1; then
  log "installing the docker compose plugin…"
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -qq && apt-get install -y -qq docker-compose-plugin || true
  fi
fi
docker compose version >/dev/null 2>&1 \
  || die "docker compose v2 plugin is required (we can't install it here). Install 'docker-compose-plugin' and re-run."

# --- 2. host-freeze protection ---
# Cap desktop memory at (host RAM - 1 GB), so a runaway desktop can't take the host down.
TOTAL_KB="$(awk '/MemTotal/{print $2}' /proc/meminfo 2>/dev/null || echo 0)"
if [ "$TOTAL_KB" -gt 0 ]; then
  MEM_BYTES=$(( (TOTAL_KB - 1024*1024) * 1024 ))
  [ "$MEM_BYTES" -lt $((512*1024*1024)) ] && MEM_BYTES=$((512*1024*1024))
else
  MEM_BYTES=0
fi
export DESKTOP_MEM_BYTES="$MEM_BYTES"
log "desktop memory cap: $((MEM_BYTES/1024/1024)) MB"

# systemd watchdog: a truly hung host reboots itself and comes back locked. Opt-out.
if [ "${NO_WATCHDOG:-0}" != "1" ]; then
  if [ -d /etc/systemd/system.conf.d ]; then
    printf '[Manager]\nRuntimeWatchdogSec=30\nRebootWatchdogSec=2min\n' \
      > /etc/systemd/system.conf.d/elsedesk-watchdog.conf 2>/dev/null \
      && log "systemd watchdog set (RuntimeWatchdogSec=30)" || warn "could not set watchdog (need root?)"
  else
    warn "no /etc/systemd/system.conf.d — skipping the watchdog (not a systemd host?)"
  fi
fi

# --- 3. swap warning (a plaintext leak path) ---
if [ "$(awk '/SwapTotal/{print $2}' /proc/meminfo 2>/dev/null || echo 0)" -gt 0 ]; then
  warn "Swap is ON. Under memory pressure, decrypted data can spill to disk unencrypted."
  warn "We cap desktop memory, so the host should not need swap. To disable it now:"
  warn "  sudo swapoff -a   (and remove the swap line from /etc/fstab to persist)"
fi

# --- 3b. host OS security updates ---
# Manual by default (you control all updates). Opt in to non-disruptive auto-patching of
# the HOST's own packages with ENABLE_AUTO_SECURITY_UPDATES=1 — reboot stays OFF, so a
# kernel patch installs but waits for you to reboot. Never touches the desktop session.
if [ "${ENABLE_AUTO_SECURITY_UPDATES:-0}" = "1" ] && command -v apt-get >/dev/null 2>&1; then
  log "enabling automatic host security patches (no auto-reboot)…"
  apt-get install -y -qq unattended-upgrades >/dev/null 2>&1 || true
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' \
    > /etc/apt/apt.conf.d/20elsedesk-auto-upgrades 2>/dev/null || true
  printf 'Unattended-Upgrade::Automatic-Reboot "false";\n' \
    > /etc/apt/apt.conf.d/51elsedesk-no-reboot 2>/dev/null || true
else
  warn "Host OS updates are MANUAL. Keep the box patched: 'sudo apt update && sudo apt upgrade'."
  warn "  (Or re-run with ENABLE_AUTO_SECURITY_UPDATES=1 to auto-install security patches, no reboot.)"
fi

# --- 4. data dir, build, setup, up ---
export DATA_HOST_DIR="${DATA_HOST_DIR:-/var/lib/elsedesk/data}"
mkdir -p "$DATA_HOST_DIR"

# The no-domain default (sslip.io HTTPS) needs the server's PUBLIC IP. We read a candidate
# from the default route (no external call) but pass it only as a HINT (DETECTED_IP) — setup
# ALWAYS asks and never press-Enter-accepts it, because on NAT'd clouds (AWS/GCP/Azure) this
# is the private address and would bake a dead sslip.io name. An explicit PUBLIC_IP set by
# the user is deliberate and is honored as-is (this block is skipped).
if [ -z "${PUBLIC_IP:-}" ] && [ "${LOCAL:-0}" != "1" ] && [ -z "${DOMAIN:-}" ]; then
  DETECTED_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src"){print $(i+1); exit}}' || true)"
  export DETECTED_IP
  [ -n "$DETECTED_IP" ] && log "detected a server IP: $DETECTED_IP (setup will ask you to confirm the PUBLIC one)" \
    || warn "could not detect a server IP — setup will ask for it."
fi

STREAMER="${STREAMER:-guacamole}"
export STREAMER
export COMPOSE_FILE="docker-compose.yml:infra/compose/${STREAMER}.yml"
# --pull so a re-run actually fetches the latest base images (OS security patches);
# without it, Docker reuses cached layers and an "upgrade" would change nothing.
# FORCE_REBUILD=1 adds --no-cache to also re-run apt even when the base tag is unchanged.
BUILD_FLAGS="--pull"
[ "${FORCE_REBUILD:-0}" = "1" ] && BUILD_FLAGS="--pull --no-cache"

# A re-run RECREATES (the update path: pull new code, re-run, pick up the fixes). If the
# box was set up before, stop the running stack FIRST — using the streamer it was last
# set up with (from .env), so teardown never mismatches the overlay — so the new images
# and config actually take effect and no stale container lingers. KEEP the data + creds
# volumes: `down` without `-v`, and the data dir is never touched. Same password → the
# data is intact; a different password is refused by setup, loud and clear.
if [ -f .env ]; then
  OLD_STREAMER="$(sed -n 's/^STREAMER=//p' .env)"
  log "recreating: stopping the running stack (was: ${OLD_STREAMER:-guacamole})…"
  docker rm -f elsedesk-desktop >/dev/null 2>&1 || true
  COMPOSE_FILE="docker-compose.yml:infra/compose/${OLD_STREAMER:-guacamole}.yml" \
    docker compose down --remove-orphans >/dev/null 2>&1 || true
fi

# Order matters: setup writes .env, and `docker compose build` needs those vars (e.g.
# RDP_PASSWORD) to interpolate the compose file. So build ONLY the CLI image first (a
# plain docker build, no compose), run setup, THEN build the rest.
log "building the setup tool…"
docker volume create elsedesk_state >/dev/null
docker build $BUILD_FLAGS -t elsedesk-cli -f packages/cli/Dockerfile .

log "running setup (web address + the two passwords)…"
# Allocate a TTY only when we have one, so the password prompts stay hidden when the
# installer is run normally (download-then-run), and it still works if piped.
TTY_FLAG="-i"; [ -t 0 ] && TTY_FLAG="-it"
docker run --rm $TTY_FLAG \
  -e STREAMER -e DOMAIN -e PUBLIC_IP -e DETECTED_IP -e LOCAL -e SELF_SIGNED -e ACME_EMAIL \
  -e DATA_HOST_DIR -e DESKTOP_MEM_BYTES -e HTTP_PORT -e HTTPS_PORT \
  -e REPO_DIR=/repo -e STATE_DIR=/state \
  -v "$REPO_DIR":/repo -v elsedesk_state:/state \
  elsedesk-cli setup

log "building images (this can take a while the first time)…"
docker compose build $BUILD_FLAGS

# --- 4b. host capability self-test ---
# The one thing that MUST work is the encrypted-volume mount (gocryptfs over FUSE). Some
# hosts block it — notably recent Ubuntu's AppArmor profile on fusermount3. Prove it now,
# with a throwaway volume (no real data, no password), BEFORE the long desktop-image build
# and before the stack starts — so an unsupported host fails here with clear advice, not
# with a mysterious "could not open the desktop" after the passwords are set. The ops
# service already carries the right FUSE grants, so `run` tests the real environment.
# Override with SKIP_SELFTEST=1 to try anyway (not recommended).
if [ "${SKIP_SELFTEST:-0}" != "1" ]; then
  log "checking this host can mount the encrypted volume…"
  docker compose run --rm --no-deps ops node dist/index.js selftest \
    || die "Host self-test failed — this server cannot mount the encrypted volume (FUSE).
  Tested on Ubuntu 22.04 / 24.04 LTS on an ordinary virtual machine. Likely causes: a host
  security policy (AppArmor/SELinux) blocking FUSE, or a shared-kernel \"container\" VPS
  (OpenVZ/Virtuozzo/LXC). To try anyway: re-run with SKIP_SELFTEST=1 (not recommended)."
fi

docker compose --profile build build $BUILD_FLAGS   # the desktop image (ops runs it, not compose)

log "starting the stack…"
docker compose up -d

# Show the actual URL (setup wrote it to .env as SITE_URL). Values in .env are unquoted.
SITE_URL="$(sed -n 's/^SITE_URL=//p' .env 2>/dev/null)"
if [ -n "$SITE_URL" ]; then
  log "up. Open in your browser:  $SITE_URL"
else
  log "up. See the URL printed by setup above (or your DOMAIN)."
fi
# The one thing we cannot check from inside the box: whether the provider lets the world in.
log "Not loading? Check your provider's firewall / security group allows incoming 80 and 443."
