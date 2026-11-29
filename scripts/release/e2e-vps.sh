#!/bin/sh
# Ephemeral VPS e2e run: create a throwaway EC2 box, install ElseDesk on it with the REAL
# installer (real Let's Encrypt HTTPS), run the browser e2e suite against it, then DELETE the box
# — always. Three jobs: create the box, do the first install (get the installer → run it), destroy
# the box. The tests themselves handle everything after that (resets, re-runs — backend.ts).
# The installer is either built from this checkout or the latest release (E2E_INSTALLER, below).
#
# It uses YOUR `aws` CLI credentials — nothing is stored here. The box is a t3.medium and lives
# ~10-15 min per run. Give the IAM user only the permissions it needs (see test/e2e/README.md),
# and lock it to t3.medium so nothing pricier can ever launch.
#
# Two guards against a leaked (paid) box — teardown must ALWAYS run:
#   1. a shell `trap` on EXIT/INT/TERM — terminates the box + deletes its security group when the
#      script exits OR is signalled. GitHub cancels / times-out a job with SIGTERM, and on
#      ubuntu-latest `/bin/sh` is dash, whose EXIT-only trap does NOT fire on a signal — so we must
#      list INT and TERM explicitly, or a cancelled/timed-out job would leak the box. This is the
#      immediate guard, and it covers every normal / failed / cancelled exit path.
#   2. an external reaper (`e2e-vps-reap.sh`) that runs AFTER the workflow, on its own runner (a `reap`
#      job coupled to the weekly run) — so it still fires if THIS runner is hard-killed after the box
#      exists but before teardown. To clean up promptly and safely, we tag the box with the GitHub run
#      id (`gh-run-id`, below): the reaper terminates exactly that run's box, plus an age sweep as a
#      catch-all. No in-box shutdown timer — one shared fate with the box and misfired on newer Ubuntu
#      (26.04 ran `bootcmd: shutdown -h +120` before logind was up and powered off in ~15s). See docs/dev/ci.md.
#   `--instance-initiated-shutdown-behavior terminate` (below) is kept as a cheap extra: if the guest
#   ever powers itself off, the box terminates rather than lingering (stopped, still paying for EBS).
#
# Validate safely first (creates nothing):   DRY_RUN=1 sh scripts/release/e2e-vps.sh
# Real run:                                   sh scripts/release/e2e-vps.sh
#
# Config (env → default):
#   AWS_PROFILE       E2E_AWS_PROFILE_NAME    the dedicated narrow profile (never your default/ops creds)
#   STREAMER          guacamole               which streamer to install + test (one per box)
#   E2E_INSTALLER     build                   build = make the installer from this checkout, copy it up;
#                                             release = the box downloads the latest release (README URL)
#   E2E_AWS_REGION    eu-north-1              region to launch in
#   E2E_AWS_KEY_NAME  E2E_KEY_PAIR_NAME       the AWS key-pair NAME to attach
#   E2E_VPS_KEY       ~/.ssh/E2E_SSH_KEY_FILE.pem  the matching local private key
#   INSTANCE_TYPE     t3.medium              (your IAM user should forbid anything bigger)
#   E2E_VOLUME_GB     30                     root disk (the 8 GB AMI default is too small)
#   E2E_GREP          (unset)                run only tests whose title matches (debug one test)
#
# In CI the box is also tagged `gh-run-id=$GITHUB_RUN_ID` (auto-set by GitHub Actions) so the coupled
# reaper can find and terminate exactly this run's box. Locally $GITHUB_RUN_ID is unset → no such tag.
set -eu
cd "$(dirname "$0")/../.."

# AWS_PROFILE: unset → default to the dedicated narrow profile (so we never touch your default /
# ops_* creds). Explicitly empty (how CI invokes us) → UNSET it, so the aws CLI falls back to the
# OIDC env creds. We must unset, not export "": an empty AWS_PROFILE is read as a profile literally
# named "" and every aws call fails "The config profile () could not be found".
if [ -z "${AWS_PROFILE+set}" ]; then
  export AWS_PROFILE=E2E_AWS_PROFILE_NAME
elif [ -z "$AWS_PROFILE" ]; then
  unset AWS_PROFILE
fi
export AWS_PAGER="" # never page (a JSON aws call would otherwise stall on `less` in a pty)
REGION="${E2E_AWS_REGION:-eu-north-1}"
KEY_NAME="${E2E_AWS_KEY_NAME:-E2E_KEY_PAIR_NAME}"
KEY_FILE="${E2E_VPS_KEY:-$HOME/.ssh/E2E_SSH_KEY_FILE.pem}"
TYPE="${INSTANCE_TYPE:-t3.medium}"
VOLUME_GB="${E2E_VOLUME_GB:-30}"  # 8 GB (the AMI default) is too small for ElseDesk's images
STREAMER="${STREAMER:-guacamole}" # one streamer per box (bootstrap installs one) → tests vps-$STREAMER
INSTALL_FROM="${E2E_INSTALLER:-build}"
# The README's install URL, exactly — keep the two in sync. `release` mode downloads from it.
RELEASE_URL="https://github.com/ElseDesk/ElseDesk/releases/latest/download/elsedesk-install.sh"
# The streamer is in the tag so two same-second runs (the nightly's matrix) can't collide on the
# security-group name.
TAG="elsedesk-e2e-$STREAMER-$(date +%s)"
# The e2e test passwords (match test/e2e/lib/config.ts — throwaway creds, not secrets).
ACCESS="test-access-pw"; DURESS="test-duress-pw"

aws() { command aws --region "$REGION" "$@"; } # every call is regioned

# --- preflight ---
case "$INSTALL_FROM" in
  build | release) ;;
  *) echo "[e2e-vps] E2E_INSTALLER must be 'build' or 'release', not '$INSTALL_FROM'"; exit 1 ;;
esac
command -v aws >/dev/null   || { echo "[e2e-vps] need the aws CLI"; exit 1; }
command -v scp >/dev/null || { echo "[e2e-vps] need scp"; exit 1; }
[ -f "$KEY_FILE" ]          || { echo "[e2e-vps] private key not found: $KEY_FILE"; exit 1; }
aws sts get-caller-identity >/dev/null || { echo "[e2e-vps] aws not configured (no creds?)"; exit 1; }

# --- latest Ubuntu AMI (Canonical's account); E2E_UBUNTU_VERSION overrides (default 24.04) ---
UBUNTU_VERSION="${E2E_UBUNTU_VERSION:-24.04}"
AMI_INFO="$(aws ec2 describe-images --owners 099720109477 \
  --filters "Name=name,Values=ubuntu/images/hvm-ssd*/ubuntu-*-${UBUNTU_VERSION}-amd64-server-*" 'Name=state,Values=available' \
  --query 'sort_by(Images,&CreationDate)[-1].[ImageId,RootDeviceName]' --output text)"
AMI="$(printf '%s' "$AMI_INFO" | awk '{print $1}')"
ROOT_DEV="$(printf '%s' "$AMI_INFO" | awk '{print $2}')"
[ -n "$AMI" ] && [ "$AMI" != None ] || { echo "[e2e-vps] no Ubuntu $UBUNTU_VERSION AMI found in $REGION"; exit 1; }
echo "[e2e-vps] region=$REGION ubuntu=$UBUNTU_VERSION type=$TYPE streamer=$STREAMER installer=$INSTALL_FROM ami=$AMI root=$ROOT_DEV disk=${VOLUME_GB}GB"

# --- dry run: validate the RunInstances permission + params, create nothing ---
if [ "${DRY_RUN:-}" = 1 ]; then
  echo "[e2e-vps] DRY_RUN — checking we may launch a $TYPE (nothing is created)…"
  OUT="$(aws ec2 run-instances --dry-run --image-id "$AMI" --instance-type "$TYPE" --key-name "$KEY_NAME" \
    --block-device-mappings "DeviceName=$ROOT_DEV,Ebs={VolumeSize=$VOLUME_GB,VolumeType=gp3,DeleteOnTermination=true}" 2>&1)" || true
  if printf '%s' "$OUT" | grep -qi DryRunOperation; then
    echo "[e2e-vps] OK — allowed to launch a $TYPE."; exit 0
  fi
  echo "[e2e-vps] DRY RUN FAILED:"; echo "$OUT"; exit 1
fi

# --- teardown: ALWAYS — terminate the box, then delete its security group ---
IID=""; SG_ID=""
cleanup() {
  set +e
  if [ -n "$IID" ]; then
    echo "[e2e-vps] terminating ${IID}…"
    aws ec2 terminate-instances --instance-ids "$IID" >/dev/null 2>&1
    aws ec2 wait instance-terminated --instance-ids "$IID" >/dev/null 2>&1
  fi
  [ -n "$SG_ID" ] && aws ec2 delete-security-group --group-id "$SG_ID" >/dev/null 2>&1
  echo "[e2e-vps] cleaned up."
}
# EXIT alone is not enough: dash (ubuntu-latest's /bin/sh) skips an EXIT-only trap on a signal, and
# GitHub cancels / times-out a job with SIGTERM — so a bare EXIT trap would leak the box. Trap the
# signals to `exit`, which then runs the EXIT trap: cleanup fires exactly once on any exit path.
trap cleanup EXIT
trap 'exit 143' TERM # 128+15
trap 'exit 130' INT  # 128+2

# --- security group (SSH + HTTP + HTTPS), deleted in cleanup ---
SG_ID="$(aws ec2 create-security-group --group-name "$TAG" --description "ephemeral elsedesk e2e" --query GroupId --output text)"
for P in 22 80 443; do
  aws ec2 authorize-security-group-ingress --group-id "$SG_ID" --protocol tcp --port "$P" --cidr 0.0.0.0/0 >/dev/null
done

# --- create the box (no in-box self-terminate timer — the external reaper is guard #2; see top) ---
# Tags are applied AT CREATE, so the reaper can find this box even if we lose track of it: Name always,
# plus gh-run-id in CI so the coupled reaper can terminate exactly this run's box.
TAGS="{Key=Name,Value=$TAG}"
[ -n "${GITHUB_RUN_ID:-}" ] && TAGS="$TAGS,{Key=gh-run-id,Value=$GITHUB_RUN_ID}"
IID="$(aws ec2 run-instances --image-id "$AMI" --instance-type "$TYPE" --key-name "$KEY_NAME" \
  --security-group-ids "$SG_ID" --instance-initiated-shutdown-behavior terminate \
  --block-device-mappings "DeviceName=$ROOT_DEV,Ebs={VolumeSize=$VOLUME_GB,VolumeType=gp3,DeleteOnTermination=true}" \
  --tag-specifications "ResourceType=instance,Tags=[$TAGS]" \
  --query 'Instances[0].InstanceId' --output text)"
echo "[e2e-vps] launched $IID; waiting for it to run…"
aws ec2 wait instance-running --instance-ids "$IID"
IP="$(aws ec2 describe-instances --instance-ids "$IID" --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)"
echo "[e2e-vps] public ip=$IP; waiting for SSH…"

END=$(( $(date +%s) + 180 ))
until ssh -i "$KEY_FILE" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=8 "ubuntu@$IP" true 2>/dev/null; do
  [ "$(date +%s)" -ge "$END" ] && { echo "[e2e-vps] SSH never came up"; exit 1; }
  sleep 5
done

# --- install ElseDesk the HONEST way: put the real self-contained installer on the box and run it
#     — what a user does (download elsedesk-install.sh, then `sudo sh` it). It self-extracts to
#     /opt/elsedesk and runs bootstrap.sh (real HTTPS on <ip-dashes>.sslip.io). No rsync.
#     Where the installer comes from (E2E_INSTALLER):
#       build   — built here from this checkout, then copied up: any revision, released or not.
#       release — the box downloads the latest release from the README's URL: what users get.
#     The tests below always come from this checkout. That's fine while main and the latest release
#     stay close; a test for a feature the release doesn't have yet will fail in `release` mode. ---
if [ "$INSTALL_FROM" = release ]; then
  # Log which release it is (the redirect names its tag) and the file's checksum (compare it with
  # that release's SHA256SUMS by hand if you need to).
  echo "[e2e-vps] downloading the latest release on the box (the README's URL)…"
  ssh -i "$KEY_FILE" -o StrictHostKeyChecking=accept-new "ubuntu@$IP" \
    "curl -fsS -o /dev/null -w '[e2e-vps] release: %{redirect_url}\n' '${RELEASE_URL%/download/*}' \
      && curl -fsSL '$RELEASE_URL' -o /home/ubuntu/elsedesk-install.sh \
      && sha256sum /home/ubuntu/elsedesk-install.sh"
else
  echo "[e2e-vps] building the installer from this checkout + copying it up…"
  INSTALLER="$(mktemp -t elsedesk-install.XXXXXX)"
  sh scripts/release/make-installer.sh "$INSTALLER" >/dev/null
  scp -i "$KEY_FILE" -o StrictHostKeyChecking=accept-new "$INSTALLER" "ubuntu@$IP:/home/ubuntu/elsedesk-install.sh"
  rm -f "$INSTALLER"
fi
echo "[e2e-vps] running the installer on the box (real install)…"
ssh -i "$KEY_FILE" -o StrictHostKeyChecking=accept-new "ubuntu@$IP" \
  "printf '%s\n%s\n%s\n%s\noff\n' '$ACCESS' '$ACCESS' '$DURESS' '$DURESS' | sudo env PUBLIC_IP=$IP NO_WATCHDOG=1 STREAMER=$STREAMER sh /home/ubuntu/elsedesk-install.sh"

# --- run the vps e2e projects against the real box; the trap tears it down afterwards ---
# E2E_GREP (optional) narrows to matching test titles, e.g. E2E_GREP="real host reboot" to debug one.
set --
[ -n "${E2E_GREP:-}" ] && set -- --grep "$E2E_GREP"
echo "[e2e-vps] running the vps e2e projects over real HTTPS…${E2E_GREP:+ (grep: $E2E_GREP)}"
E2E_VPS_HOST="ubuntu@$IP" E2E_VPS_KEY="$KEY_FILE" E2E_STACK_NAME=elsedesk E2E_VPS_PUBLIC_IP="$IP" \
  npx playwright test -c test/e2e/playwright.config.ts --project="vps-$STREAMER" "$@"
