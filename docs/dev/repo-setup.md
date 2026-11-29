# Repo settings (how `main` is protected)

The merge gate has two halves. What CI runs is [`ci.md`](ci.md); this file is the other half — the **GitHub settings** (branch protection, merge methods, private vulnerability reporting). They live in GitHub, not in the code, so they don't travel with a clone: this file is how to re-create them on a new repo, or restore them if someone changes them by hand. Everything is done with the `gh` CLI so it's reviewable and repeatable.

Set the target repo once, then run the two blocks:

```sh
REPO=ElseDesk/ElseDesk   # owner/name of the repo to configure
```

## 1. Allowed merge methods — squash + rebase, no merge commit

Keeps `main`'s history linear (no merge bubbles).

```sh
gh api -X PATCH "repos/$REPO" \
  -F allow_merge_commit=false \
  -F allow_squash_merge=true \
  -F allow_rebase_merge=true
```

## 2. Branch protection on `main`

Require the CI check + one approval before any merge. Enforced for everyone except repo admins — see the note under the list for why.

```sh
gh api -X PUT "repos/$REPO/branches/main/protection" --input - <<'JSON'
{
  "required_status_checks": { "strict": true, "checks": [ { "context": "types · tests · lint" } ] },
  "enforce_admins": false,
  "required_pull_request_reviews": { "required_approving_review_count": 1, "dismiss_stale_reviews": true },
  "restrictions": null,
  "required_linear_history": true,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}
JSON
```

What each line buys us:

- **required_status_checks.checks — `types · tests · lint`** — the CI job in `.github/workflows/ci.yml` must be green. This string is the job's `name:` — if you rename the job, change it here too.
- **strict: true** — the PR must be up to date with `main` before it can merge, so the merged result is what was actually tested. Costs a quick re-sync when someone else merges first.
- **enforce_admins: false** — repo admins can bypass the gate (see the note below). Set it to `true` to bind admins too.
- **required_pull_request_reviews: 1 + dismiss_stale_reviews** — one other maintainer must approve, and a new push drops stale approvals. You can't approve your own PR, so a lone worker needs a second person (or admin bypass).
- **required_linear_history: true** — enforces the no-merge-commit rule from section 1 at the branch level.
- **allow_force_pushes / allow_deletions: false** — `main` can't be force-pushed or deleted.
- **required_conversation_resolution: true** — every PR comment must be resolved before merge.

**Why `enforce_admins` is `false` here.** Admins need a way to merge without waiting: their own PR (you can't approve your own), or a PR with a failing check (for example, a flaky test). So admins can skip the gate when they choose to. Everyone else stays fully gated (green + one approval). Set `enforce_admins: true` to bind admins too.

## Check what's set

```sh
gh api "repos/$REPO/branches/main/protection" \
  --jq '{check: .required_status_checks.checks, strict: .required_status_checks.strict, reviews: .required_pull_request_reviews.required_approving_review_count, admins: .enforce_admins.enabled, linear: .required_linear_history.enabled}'
```

## Order matters on a fresh repo

Branch protection can only require a check GitHub has already seen. So on a new repo: land `.github/workflows/ci.yml` on `main` first (open a PR, let CI run once), **then** apply section 2. Turning protection on before the check has ever run wedges the very first PR (it waits forever on a check that doesn't exist).

## 3. Security reporting + repo description

```sh
# SECURITY.md points reporters at GitHub's private vulnerability reporting. The feature
# is OFF by default on public repos — without this, the "Report a vulnerability" button
# does not exist.
gh api -X PUT "repos/$REPO/private-vulnerability-reporting"

# A one-line description for the repo page and search results.
gh repo edit "$REPO" --description "A private Linux desktop in the browser — encrypted at rest, with a duress password. Alpha."
```

## 4. Release tags + immutable releases

Pushing a `v*` tag publishes a release ([release.md](release.md)), so only org admins may create, move or delete those tags. Immutable releases lock a published release's files and tag. Turn both on **before** the first release.

```sh
gh api -X POST "repos/$REPO/rulesets" --input - <<'JSON'
{
  "name": "release tags",
  "target": "tag",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/tags/v*"], "exclude": [] } },
  "rules": [ { "type": "creation" }, { "type": "update" }, { "type": "deletion" } ],
  "bypass_actors": [ { "actor_type": "OrganizationAdmin", "bypass_mode": "always" } ]
}
JSON
gh api -X PUT "repos/$REPO/immutable-releases"
gh api "repos/$REPO/immutable-releases"   # check: → {"enabled": true, ...}
```

Or in the web UI: **Settings → Rules → Rulesets → New tag ruleset** (`v*`; restrict creations, updates and deletions; bypass: organization admins), and **Settings → General → Releases → Enable release immutability**.
