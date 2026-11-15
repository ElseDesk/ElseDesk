#!/bin/sh
# Dev-only launcher for the gate, for local browser preview WITHOUT Docker.
# Sets up a throwaway state dir + mailbox, seeds a demo credential, and runs the built
# gate. NOT part of the product — real deploys run the gate in its container.
set -eu
cd "$(dirname "$0")/../.."

DEV="${TMPDIR:-/tmp}/elsedesk-dev-gate"
mkdir -p "$DEV/state" "$DEV/mailbox/cmd" "$DEV/mailbox/result"

npm run build -w @elsedesk/shared -w @elsedesk/gate >/dev/null 2>&1 || npm run build >/dev/null

node --input-type=module -e '
import { makeCredentials, saveCredentials, writeJsonAtomic } from "./packages/shared/dist/index.js";
const dev = process.argv[1];
await saveCredentials(dev + "/state/creds.json", await makeCredentials("access-pw", "duress-pw"));
await writeJsonAtomic(dev + "/mailbox/status.json", {
  state: process.env.DEV_STATE || "locked",
  updatedAt: Date.now(), bootId: "dev",
  diskFreeBytes: 5_000_000_000, diskTotalBytes: 10_000_000_000,
  uptimeSeconds: 3600, imageBuiltAt: Date.now() - 45 * 86400000, streamer: "guacamole",
});
' "$DEV"

export STATE_DIR="$DEV/state"
export MAILBOX_DIR="$DEV/mailbox"
export STREAMER=guacamole
export PORT="${PORT:-8777}"
# dev-gate runs the gate with no GATE_BASE, so it's the no-decoy layout: login at /login.
echo "dev-gate: http://localhost:$PORT/login  (access-pw / duress-pw)"
exec node packages/gate/dist/index.js
