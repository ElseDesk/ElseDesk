#!/bin/sh
# Make the encrypted-data directory a SHARED mount in the host's mount namespace, so a
# gocryptfs mount ops makes there propagates to the desktop container. Idempotent: safe
# to run on every `up` (mount propagation does not survive a host reboot).
#
# DATA_HOST_DIR is the host path of the data directory (e.g. /var/lib/elsedesk/data or a
# local ./data in dev). We run inside the host's mount namespace via nsenter.
set -eu

: "${DATA_HOST_DIR:?DATA_HOST_DIR must be set}"

nsenter -t 1 -m -- sh -eu -c '
  dir="$1"
  mkdir -p "$dir"
  # Try to mark it shared; if it is not a mount point yet, bind it to itself first.
  mount --make-rshared "$dir" 2>/dev/null || {
    mount --bind "$dir" "$dir"
    mount --make-rshared "$dir"
  }
  echo "mount-init: $dir is now a shared mount"
' -- "$DATA_HOST_DIR"
