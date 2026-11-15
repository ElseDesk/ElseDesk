#!/bin/sh
# e2e-vps-reap.sh — the orphan reaper. An external backstop so a failed or hard-killed VPS run can
# never leak a paid box. In CI it runs as a `reap` job COUPLED to each weekly VPS run
# (.github/workflows/weekly.yml): a separate job (`needs: [vps], if: always()`) on its OWN runner, so
# it still fires if a vps runner is hard-killed after the box exists but before its trap tore it down.
#
# It terminates a box if EITHER:
#   - it carries THIS run's tag (gh-run-id == GH_RUN_ID) — the run we're coupled to. Prompt + safe:
#     only CI boxes carry gh-run-id and it is this exact run, never a dev's local box.
#   - it is older than MAX_AGE_MIN — a catch-all for anything a previous run missed. Safe: older than
#     the longest possible run (> the 45-min job timeout), so never a live box.
# We do NOT arm a shutdown timer inside the box: that shares fate with the box and misfired on Ubuntu
# 26.04 (bootcmd ran before logind was up and powered the box off in ~15s). See docs/dev/ci.md.
#
# It is the SECOND of two teardown guards (see scripts/release/e2e-vps.sh); the first is the wrapper's
# shell `trap` (immediate teardown on every normal / cancelled / failed exit). Tag-on-create makes the
# box findable here even if the wrapper lost track of it.
#
# By hand any time:
#   DRY_RUN=1 sh scripts/release/e2e-vps-reap.sh    # list what WOULD be reaped — terminates NOTHING
#   sh scripts/release/e2e-vps-reap.sh              # reap
#
# It needs no permissions beyond the ones e2e-vps.sh already uses (ec2:DescribeInstances +
# ec2:TerminateInstances — see the least-priv policy in test/e2e/README.md).
#
# Config (env → default):
#   AWS_PROFILE    E2E_AWS_PROFILE_NAME  dedicated narrow profile; explicitly empty (CI) → OIDC env creds
#   E2E_AWS_REGION eu-north-1      region to sweep (e2e is region-locked)
#   E2E_REAP_TAG   elsedesk-e2e-  the Name-tag prefix that marks our ephemeral boxes
#   MAX_AGE_MIN    120             age catch-all — MUST exceed the 45-min job timeout
#   GH_RUN_ID      (unset)         terminate boxes tagged gh-run-id==this, regardless of age
#   DRY_RUN        (unset)         1 → list only, terminate nothing
#   FAIL_ON_REAP   0               1 → exit non-zero if anything was reaped (turn a reap into a red build)
set -eu
cd "$(dirname "$0")/../.." # run from anywhere (consistent with the other scripts)

# AWS_PROFILE: same rule as e2e-vps.sh — unset → the narrow profile; explicitly empty (how CI invokes
# us) → UNSET it so the aws CLI falls back to the OIDC env creds.
if [ -z "${AWS_PROFILE+set}" ]; then
  export AWS_PROFILE=E2E_AWS_PROFILE_NAME
elif [ -z "$AWS_PROFILE" ]; then
  unset AWS_PROFILE
fi
export AWS_PAGER="" # never page (a JSON aws call would otherwise stall on `less` in a pty)
REGION="${E2E_AWS_REGION:-eu-north-1}"
PREFIX="${E2E_REAP_TAG:-elsedesk-e2e-}"
MAX_AGE_MIN="${MAX_AGE_MIN:-120}"
GH_RUN_ID="${GH_RUN_ID:-}"
FAIL_ON_REAP="${FAIL_ON_REAP:-0}"

aws() { command aws --region "$REGION" "$@"; } # every call is regioned

command -v aws >/dev/null              || { echo "[reap] need the aws CLI"; exit 1; }
aws sts get-caller-identity >/dev/null || { echo "[reap] aws not configured (no creds?)"; exit 1; }

to_epoch() { # ISO8601 → epoch seconds; GNU date (CI/Linux) first, then BSD/macOS
  _d="$1"
  date -d "$_d" +%s 2>/dev/null && return 0
  _d="${_d%.*}"; _d="${_d%Z}"; _d="${_d%+00:00}"
  date -ju -f "%Y-%m-%dT%H:%M:%S" "$_d" +%s 2>/dev/null
}

NOW="$(date +%s)"
echo "[reap] region=$REGION tag='${PREFIX}*' max-age=${MAX_AGE_MIN}m${GH_RUN_ID:+ run-id=$GH_RUN_ID}${DRY_RUN:+ (DRY_RUN — terminates nothing)}"

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

# Every ephemeral box is tagged at CREATE (Name=elsedesk-e2e-…, plus gh-run-id in CI), so even a box
# the wrapper lost track of is findable here. Only not-yet-terminated states.
aws ec2 describe-instances \
  --filters "Name=tag:Name,Values=${PREFIX}*" \
            "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].[InstanceId,LaunchTime,State.Name,Tags[?Key==`Name`]|[0].Value,Tags[?Key==`gh-run-id`]|[0].Value]' \
  --output text > "$TMP"

if [ ! -s "$TMP" ]; then
  echo "[reap] no ephemeral e2e instances alive — nothing to do."
  exit 0
fi

REAPED=0; KEPT=0; TAB="$(printf '\t')"
# Input is a FILE (not a pipe), so the loop runs in this shell and the counters survive it.
while IFS="$TAB" read -r IID LAUNCH STATE NAME GHRUNID; do
  [ -n "$IID" ] || continue
  # Belt-and-suspenders: never terminate anything whose Name doesn't match our prefix.
  case "$NAME" in
    "$PREFIX"*) : ;;
    *) echo "[reap] ! $IID name='$NAME' doesn't match '${PREFIX}*' — skipping"; continue ;;
  esac
  AGE_MIN="?"
  if EPOCH="$(to_epoch "$LAUNCH")"; then AGE_MIN=$(( ( NOW - EPOCH ) / 60 )); fi
  # Reap this run's box (by tag, any age) or any box older than a whole run (catch-all).
  WHY=""
  if [ -n "$GH_RUN_ID" ] && [ "$GHRUNID" = "$GH_RUN_ID" ]; then
    WHY="this run (gh-run-id=$GHRUNID)"
  elif [ "$AGE_MIN" != "?" ] && [ "$AGE_MIN" -ge "$MAX_AGE_MIN" ]; then
    WHY="age=${AGE_MIN}m >= ${MAX_AGE_MIN}m"
  fi
  if [ -n "$WHY" ]; then
    echo "[reap] ORPHAN $IID ($NAME) state=$STATE — $WHY -> terminate"
    if [ "${DRY_RUN:-}" != 1 ]; then
      if aws ec2 terminate-instances --instance-ids "$IID" >/dev/null 2>&1; then
        echo "[reap]   terminated $IID"
      else
        echo "[reap]   ! FAILED to terminate $IID — will retry next run"
      fi
    fi
    REAPED=$(( REAPED + 1 ))
  else
    echo "[reap] keep   $IID ($NAME) state=$STATE age=${AGE_MIN}m (likely a live run)"
    KEPT=$(( KEPT + 1 ))
  fi
done < "$TMP"

echo "[reap] done — orphans=${REAPED} kept=${KEPT}"
if [ "$REAPED" -gt 0 ]; then
  echo "[reap] ! reaped ${REAPED} box(es) — a run failed to clean up after itself; worth a look."
  if [ "$FAIL_ON_REAP" = 1 ]; then exit 2; fi
fi
exit 0
