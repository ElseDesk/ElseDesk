# Repo settings (how `main` is protected)

The merge gate has two halves. What CI runs is [`ci.md`](ci.md); this file is the other half — the **GitHub settings** (merge methods, the `main` ruleset, who has write access, private vulnerability reporting). They live in GitHub, not in the code, so they don't travel with a clone: this file is how to re-create them on a new repo, or restore them if someone changes them by hand. Everything is done with the `gh` CLI so it's reviewable and repeatable.

Set the target repo once, then run the two blocks:

```sh
REPO=ElseDesk/ElseDesk   # owner/name of the repo to configure
```

## 1. Allowed merge methods — squash + rebase, no merge commit

Keeps `main`'s history linear (no merge bubbles).

A squash merge makes one commit on `main`: the PR title, plus `(#N)` that links to the PR. The body stays empty. Why: GitHub's default pastes in every commit message from the branch, and early ones can describe things the PR later changed. The PR description is the place for the details.

```sh
gh api -X PATCH "repos/$REPO" \
  -F allow_merge_commit=false \
  -F allow_squash_merge=true \
  -F allow_rebase_merge=true \
  -f squash_merge_commit_title=PR_TITLE \
  -f squash_merge_commit_message=BLANK
```

## 2. The `main` ruleset

A ruleset is GitHub's newer form of branch protection. What it enforces on `main`:

- Every change goes through a PR. That includes the admin.
- A PR merges only when both CI checks pass and it's up to date with `main`.
- No approval is needed. Only the maintainer can merge (see [Who can merge](#who-can-merge)), so the merge is the review.
- The admin can bypass a failing check, but only from a PR's merge box.

```sh
gh api -X POST "repos/$REPO/rulesets" --input - <<'JSON'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/heads/main"], "exclude": [] } },
  "bypass_actors": [
    { "actor_type": "RepositoryRole", "actor_id": 5, "bypass_mode": "pull_request" }
  ],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    { "type": "pull_request", "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": true,
        "allowed_merge_methods": ["squash", "rebase"] } },
    { "type": "required_status_checks", "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [
          { "context": "types · tests · lint", "integration_id": 15368 },
          { "context": "e2e → local",          "integration_id": 15368 } ] } }
  ]
}
JSON
```

What each part buys us:

- **`bypass_actors` — the repo Admin role (`actor_id: 5`) with `bypass_mode: pull_request`.** The admin gets a "bypass rules" checkbox in a PR's merge box, for example after a flaky e2e run. Direct pushes to `main` stay blocked, even for the admin. So there's a way past a broken check, but no way onto `main` without a PR.
- **`deletion`, `non_fast_forward`** — `main` can't be deleted or force-pushed.
- **`required_linear_history`** — no merge commits. Enforces section 1 at the branch level.
- **`pull_request`** — changes reach `main` only through a PR:
  - **`required_approving_review_count: 0`** — the maintainer's own PR merges on green checks, with no bypass. You can't approve your own PR, so with 1 approval every merge would need a bypass, and a bypass skips the checks too.
  - **`required_review_thread_resolution: true`** — every PR comment must be resolved before merge.
  - **`allowed_merge_methods`** — squash or rebase, same as section 1.
- **`required_status_checks`** — both jobs in `.github/workflows/ci.yml` must pass:
  - **`types · tests · lint`** — the fast gate (`npm test`).
  - **`e2e → local`** — the local e2e suite. A docs-only PR skips it, and GitHub counts a skipped job as passed (see `ci.md`).
  - These strings are the jobs' `name:`. If you rename a job, change it here too.
  - **`integration_id: 15368`** — GitHub Actions. A check counts only if Actions reported it, so nobody can post a fake green status another way.
  - **`strict_required_status_checks_policy: true`** — the PR must be up to date with `main`, so the merged result is what was tested. The cost: when `main` moves, other open PRs must update and run their checks again (~20 min with e2e).

GitHub also adds `require_extra_approval_for_unattributed_changes: true` on its own. It's about PRs opened by GitHub's own AI agent. With 0 required approvals, it doesn't block our PRs.

### Who can merge

Only people with **write** access can merge a PR, and only the maintainer has it. So every merge is the maintainer's, and that's the review.

- **Contributors** open PRs from a fork. CI on a first-time contributor's PR waits until the maintainer clicks **Approve and run** (GitHub's default).
- **Helpers** can get the **Triage** role. They can label, assign and close issues and PRs, but can't push or merge.
- **Don't give anyone write access** before changing these rules. With 0 approvals required, they could merge with no review. The plan for a second maintainer is in `ROADMAP.md`.
- **AI agents never merge or bypass.** An agent using the maintainer's `gh` login looks exactly like the maintainer to GitHub, so only a rule can stop it. That rule is in `CLAUDE.md`.

## Check what's set

```sh
gh api "repos/$REPO/rules/branches/main" --jq '.[] | {type, parameters}'   # the rules in force on main
gh api "repos/$REPO/rulesets" --jq '.[] | {id, name, enforcement}'         # the ruleset's id
gh api "repos/$REPO/rulesets/<id>" --jq .current_user_can_bypass            # the admin should see "pull_requests_only"
```

To change the ruleset, send the full JSON again with `-X PUT "repos/$REPO/rulesets/<id>"`.

## Order matters on a fresh repo

- Apply section 2 only after `.github/workflows/ci.yml` is on `main`. Until then, PRs wait forever for checks that never run.
- If the repo still has old-style branch protection on `main`, remove it once the ruleset is on. Both would apply, and the stricter one wins: `gh api -X DELETE "repos/$REPO/branches/main/protection"`.

## 3. Security reporting + repo description

```sh
# SECURITY.md points reporters at GitHub's private vulnerability reporting. The feature
# is OFF by default on public repos — without this, the "Report a vulnerability" button
# does not exist.
gh api -X PUT "repos/$REPO/private-vulnerability-reporting"

# A one-line description for the repo page and search results.
gh repo edit "$REPO" --description "A private Linux desktop in the browser — encrypted at rest, with a duress password. Alpha."
```

## 4. Immutable releases

Once published, a release's files and tag are locked — no one can swap the installer. Turn it on **before** the first release: it covers only releases published after that.

```sh
gh api -X PUT "repos/$REPO/immutable-releases"
gh api "repos/$REPO/immutable-releases"   # check: → {"enabled": true, ...}
```

Or in the web UI: **Settings → General → Releases → Enable release immutability**.
