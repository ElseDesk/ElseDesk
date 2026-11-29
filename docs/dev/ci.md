# CI — the merge gate

`main` is protected. Every change goes in through a PR, and only the maintainer merges. A PR can merge only when it's **green**, meaning both CI checks pass:

- **`types · tests · lint`** — the fast gate, `npm test` (below).
- **`e2e → local`** — the local e2e suite. Docs-only PRs skip it (see [e2e in CI](#e2e-in-ci)).

This file says what each check runs and how to run it yourself. The GitHub-side settings (the `main` ruleset, merge methods, who can merge) and how to re-create them on another repo live in `repo-setup.md`.

## The fast gate: `npm test`

There is one command, and it's the normal one:

```
npm test
```

It runs six checks in order and stops at the first failure:

1. **typecheck** — `tsc -b` types the four product workspaces (`shared`, `gate`, `ops`, `cli`) at once, then the e2e workspace (`test/e2e`) with its own config.
2. **lint** — `eslint . --max-warnings=0`: type-aware rules (catches floating/misused promises and the like). Config in `eslint.config.js`. **Zero-warnings** — a warning fails the gate just like an error, so the merge is blocked until it's fixed (a bare `eslint .` during dev is non-fatal).
3. **format** — `prettier --check .`: code is formatted (run `npm run format` to fix). Config in `.prettierrc.json`; Markdown/YAML are left alone (see `.prettierignore`).
4. **unit tests** — `node --test` over `test/*.test.mjs`.
5. **compose** — `scripts/ci/check-compose.sh`: both streamer overlays (Guacamole + Selkies) merge and parse (`docker compose config`). Nothing starts.
6. **shell** — `scripts/ci/lint-sh.sh`: shellcheck (severity `warning`) on the product shell scripts.

A failure in *any* of them makes `npm test` red, so the PR can't merge. That's the point of a gate. Two handy fixers: `npm run format` (auto-format) and `npx eslint . --fix` (auto-fix lint).

You need Node 22 (see `.tool-versions`) and Docker running (for checks 5 and 6). Run `npm test` before you push — CI runs the exact same command, so if it's green for you it's green there.

## How CI runs it

`.github/workflows/ci.yml` is a **thin wrapper**: it checks out, installs, and runs `npm test`. **No test logic lives in the YAML** — that's a hard rule. If logic leaks into the workflow, "works in CI" and "works on my machine" drift apart. Anything the gate does must be a command you can run by hand.

Third-party GitHub Actions are pinned to a full commit SHA (a tag can be moved under us — every dependency is attack surface). shellcheck runs from a digest-pinned image for the same reason.

## Where you see results

On the PR:

- **check** — one green/red mark for the whole gate. Click **Details** for the log.
- **tests** — a per-test report panel, built from the JUnit file `npm test` writes (`test-results.xml`, git-ignored) by a pinned reporter action. Known issue: the panel currently shows 0/0/0 — the reporter can't parse the shape Node emits (see the roadmap); the **check** log is the truth.

typecheck / compose / shell detail lives in the **check** log.

## e2e in CI

The end-to-end suite (real stack, browser, both streamers) is heavy, so it's kept off the fast gate: the `check` job (types · tests · lint) reports on its own, and e2e only runs *after* it, *only if it passed*.

- **`ci.yml` → the `e2e → local` job** — the LOCAL suite (both streamers) on every PR + on main, as a second job with `needs: check`. So a red gate skips e2e (no ~20 min wasted), and a green gate is followed by e2e. It builds the stack with docker compose and drives Google Chrome, and always uploads the HTML report (`e2e-local-report`) — videos + traces + snapshot diffs — for human review.
  - **It's a required check** (the `main` ruleset — see `repo-setup.md`). If it fails by chance (a flaky run — `ROADMAP.md` lists the known ones), re-run the failed job. The maintainer can also tick bypass in the merge box.
  - **Docs-only changes skip it.** If every changed file is Markdown or `LICENSE`, the job is skipped — the e2e suite reads none of them. This applies to PRs and to merges into main. The gate's first step (`dorny/paths-filter`) decides. If that step fails, e2e runs anyway. A job skipped by its `if:` reports as passed, so a docs-only PR still merges.
  - **Keep the skip inside the job.** Don't move it to `paths-ignore` at the top of the workflow. Then the check would never start on a docs-only PR, and a required check that never starts waits forever.
  - **One CI-only step:** it runs `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` first. `ubuntu-latest` is Ubuntu 24.04, which restricts unprivileged user namespaces and would render the **Selkies** desktop black (its image sandbox needs bwrap → userns; the default **Guacamole** desktop is unaffected). Permitting it on the throwaway runner lets Selkies genuinely render, so `matchIcons` stays a real gate (not masked). It's a real 24.04 limitation, not a CI hack — see SECURITY.md / ROADMAP; when GitHub's `ubuntu-26.04` runner is GA we can switch to it and drop this line.
- **`weekly.yml`** (workflow name **`weekly`**) — the real ephemeral **VPS** run only (`e2e → vps (…)` per streamer) **weekly** (Tuesday 03:00 UTC) + on a manual "Run" button. The VPS run is slow and paid, so it's never per-PR. Weekly, not nightly: the repo sits idle for long stretches, so a nightly run is mostly waste; weekly still catches world-drift (a new Ubuntu AMI, base images, apt). The **local** suite is not repeated here — it already runs per-PR + per-merge in `ci.yml`. Like the local job, each streamer's VPS run uploads its HTML report (`e2e-vps-report-<streamer>`) — videos + traces — for human review, pass or fail.
  - **Which installer goes on the box:**
    - A scheduled run downloads the **latest release** from the README's URL — the file users get.
    - The Run button asks: `build` (the default — built from the branch you picked) or `release`.
    - The tests always come from the checked-out branch. So the weekly run assumes `main` and the latest release are close; a test for a feature the release doesn't have yet will fail there.
  - **Cleanup — two guards, no in-box timer:**
    - The wrapper's shell `trap` tears the box down on every normal / failed / cancelled exit.
    - A **cleanup job** (`reap` in the YAML; `needs: [vps], if: always()`, on its own runner — it shows as **cleanup** in the Actions UI) is the backstop for a hard-killed runner: it runs `scripts/release/e2e-vps-reap.sh`, which terminates *this run's* box (found by a `gh-run-id` tag set at launch — it can never target a dev's own box) plus any stray older than 120 min. Run it by hand with `DRY_RUN=1 sh scripts/release/e2e-vps-reap.sh`.
    - There is deliberately **no shutdown timer inside the box** — a guard that shares fate with the box can misfire with it. No extra IAM: describe + terminate are already in the role.

**How the VPS run authenticates.** AWS access is via OIDC (short-lived credentials per run — no stored cloud key); the two repo secrets are `E2E_AWS_ROLE_ARN` and `E2E_VPS_SSH_KEY`; the third-party actions are SHA-pinned. The Selkies leg runs its box on Ubuntu 26.04 (24.04 renders Selkies black; the Guacamole leg uses the default 24.04).

Here's how the OIDC role + secrets were set up (and how to reproduce on another repo) — run with an **admin** AWS profile, region `eu-north-1` (fill in `<E2E_ACCOUNT_ID>`):

```sh
# 0. One-time per account: register GitHub's OIDC provider (skip if it already exists;
#    modern AWS ignores the thumbprint for this provider).
aws iam create-open-id-connect-provider \
  --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com

# 1. Trust policy — only THIS repo's Actions may assume the role, via OIDC.
cat > /tmp/elsedesk-trust.json <<'JSON'
{ "Version": "2012-10-17", "Statement": [{
  "Effect": "Allow",
  "Principal": { "Federated": "arn:aws:iam::<E2E_ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com" },
  "Action": "sts:AssumeRoleWithWebIdentity",
  "Condition": {
    "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
    "StringLike":   { "token.actions.githubusercontent.com:sub": "repo:ElseDesk/ElseDesk:*" }
  } }] }
JSON

# 2. Create the role, then attach the SAME least-priv policy the local ephemeral user uses —
#    the JSON block in test/e2e/README.md (t3.medium only, eu-north-1). Save it to /tmp/elsedesk-policy.json.
aws iam create-role --role-name E2E_IAM_ROLE_NAME \
  --assume-role-policy-document file:///tmp/elsedesk-trust.json
aws iam put-role-policy --role-name E2E_IAM_ROLE_NAME \
  --policy-name ephemeral-e2e --policy-document file:///tmp/elsedesk-policy.json

# 3. The two GitHub secrets (gh reads the key file from disk — the value is never printed).
aws iam get-role --role-name E2E_IAM_ROLE_NAME --query Role.Arn --output text   # copy this ARN
gh secret set E2E_AWS_ROLE_ARN --repo ElseDesk/ElseDesk               # paste the ARN
gh secret set E2E_VPS_SSH_KEY  --repo ElseDesk/ElseDesk < ~/.ssh/E2E_SSH_KEY_FILE.pem
```

**Prefer the AWS Console?** Same result, no local CLI creds needed (it uses your normal admin login, and skips the account-id + thumbprint fuss). **IAM → Identity providers → Add provider → OpenID Connect**: URL `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`, click *Get thumbprint*, Add. Then **IAM → Roles → Create role → Web identity**: pick that provider + audience, set organization `ElseDesk` and repository `ElseDesk` (leave *Branch* blank so the manual button can target any branch); name it `E2E_IAM_ROLE_NAME`; then on the role, *Add permissions → Create inline policy → JSON* and paste the least-priv block from `test/e2e/README.md`. The two secrets go in **GitHub → repo Settings → Secrets and variables → Actions** (not AWS): `E2E_AWS_ROLE_ARN` = the role's ARN, `E2E_VPS_SSH_KEY` = the full contents of `~/.ssh/E2E_SSH_KEY_FILE.pem`.

**Triggering it.** The weekly workflow has no `pull_request` trigger (it's paid), so a PR never runs it. To run it on demand: **Actions → "weekly" → Run workflow** — the button can target any branch, and asks which installer to use. Or from a terminal: `gh workflow run weekly.yml --ref <branch> -f installer=build`. Before a release, run it on `main` with `build` ([`release.md`](release.md)). To run the VPS path from your own machine: `STREAMER=guacamole npm run test:e2e:vps:ephemeral` (uses your local `E2E_AWS_PROFILE_NAME` AWS profile; spins up and deletes one real box, a few cents).
