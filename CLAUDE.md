# Working in this repo

ElseDesk: a real Linux desktop in the cloud, reached in the browser, behind a **password**, with a **duress password** that wipes it and shows an innocent empty desktop. **Encrypted at rest.** Set up by one command, easy enough for a non-technical person. **Alpha — not for real use; needs a security audit.**

## Source of truth — read these first

- **`docs/requirements.md`** — what ElseDesk is: every feature, every promise, every honest limit.
- **`docs/architecture.md`** — how it's built (the pieces, their boundaries, the flows, and the "why" of each choice).

The docs are the shared truth, **not** the chat or a PR thread. Keep them current as the code changes.

## How to write (docs, commits, PRs)

Many people here are not native English speakers. Write so anyone can read fast.

- Short sentences. Common, simple words.
- Friendly and plain — not formal, not corporate.
- Be brief. Cut filler. One idea per line.
- No fancy word when a simple one works.
- The first time you use a tech term, explain it in a few plain words.
- Write for the reader of the finished doc, not for the team. A doc speaks *to* its reader ("you"), never *about* them ("the people this tool is for"). A section title is a title, not the prompt that produced it.
- No history in current-state docs. Dates, decision trails, rejected options — that's git and PR territory. A doc says what *is*, plus a short "why" where the why matters.
- One point per bullet. A bullet that grows past two or three lines is a paragraph or a sub-list trying to get out.
- Don't hard-wrap Markdown: one paragraph = one line; the editor soft-wraps it.

## How changes are made

This is security code — every change must be easy to review and hard to get subtly wrong. So:

- **Propose before you build.** For a fix or a design, lay out 2–4 **genuinely different** options — a different mechanism / place / time, not the same idea with a tweaked parameter — each with honest pros and cons, then a recommendation with the reason. The maintainers pick. (If there is truly only one sane option, say so and say why — but that's rare.)
- **Don't start a non-trivial change before the approach is agreed.** Options, pros/cons, sign-off, then code.
- **Work in small steps.** Commit often; after a step, pause so it can be reviewed and corrected.
- **Keep the docs current.** A new decision gets folded into `docs/requirements.md` / `docs/architecture.md` right away, with a short "why". The docs describe only what **is** — anything still arguable, undecided, or needing research goes to `ROADMAP.md`.

## Language & tooling

- **TypeScript** everywhere we can (strict mode). One language, so anyone can review the security code.
- **Dependencies are a judgment call, not a taboo.** Weigh the attack surface both ways (hand-rolled code is attack surface too) and by blast radius — the full rule lives in `docs/architecture.md` §1. Read what a package does before trusting it; pin what you take.
- **Plain server-rendered HTML** for the gate's pages (login, panel) — no client-side framework, and every page works with JavaScript off. A few lines of static JS are fine when they earn their place; each script must be allowed by CSP hash (today there is exactly one — see `docs/architecture.md`).
- **Shell is glue, not product logic.** On the host: `bootstrap.sh` (~200 lines — keep it small and readable). In images: tiny entrypoints. Dev/CI/release helpers under `scripts/` are shell too — they're tooling, not the product — and shellcheck gates all of it (part of `npm test`).
- `docker compose up --build` must build everything from readable source — that's how users trust us without trusting a prebuilt binary.

## The shape (details: `docs/architecture.md`)

One Docker host, private networks; the browser only ever talks to **Caddy** (TLS, one auth check, the only exposed thing). Behind it: the **gate** (ours, web-facing, powerless — login, session, panel), the **mailbox** (a RAM-only shared folder — the only bridge between the web side and the privileged side), and **ops** (ours, privileged — Docker socket + crypto — with no network listener at all). The **streamer** is a swappable module (Guacamole default, Selkies experimental). The user's home is an **encrypted volume** (gocryptfs, key derived from the password). The heart of it: **the code that faces the internet has no power, and the code with power does not face the internet.**

## Git

- **`main` is protected — nobody can push to it directly, not even the admin.** Every change goes through a PR: branch off `main`, push the branch, open a PR.
- **A PR merges only when it's green, and only the maintainer merges it.** Green = both CI checks pass: `npm test` (types + lint + format + unit tests + compose + shell) and the local e2e suite (skipped for docs-only PRs). Run `npm test` locally first — it's the exact same gate. See `docs/dev/ci.md`; the GitHub rules are in `docs/dev/repo-setup.md`.
- **Agents never merge a PR or tick bypass. Only the maintainer merges.** An agent using the maintainer's `gh` login looks exactly like the maintainer to GitHub, so this rule is the only guard. That includes `gh pr merge` and `gh pr merge --admin`.
- Commit small and often, so reviewers see progress. Plain commit messages.
- **PR titles and descriptions:** simple words, brief. No type prefixes like `ci:` or `e2e:`. A squash merge turns the title into the commit on `main`, and we may adopt a commit-prefix convention later — ad-hoc prefixes would clash with it.
- Others may be working in parallel — **`git pull --rebase origin main` before pushing your branch**.
- **Reporting:** ordinary bugs → a GitHub Issue. Security vulnerabilities → **private** reporting, never a public issue (see `SECURITY.md`).

## Repo layout

- **Root** — the build (this is the product). The two entry points live here: `docker-compose.yml` (the chassis) and `bootstrap.sh` (one-command install). The rest is grouped by role:
  - **`packages/`** — our TypeScript, one folder per npm workspace: `gate`, `ops`, `shared`, `cli`.
  - **`infra/`** — deploy plumbing: `caddy/` (front-door config), `compose/` (streamer overlays), `mount-init/`.
  - **`streamers/`** — the swappable streamer modules: `guacamole/{web,desktop}` and `selkies/`.
  - **`scripts/`** — helper scripts by lifecycle: `dev/` (local), `ci/` (the `npm test` gate), `release/` (build/ship/verify). `scripts/README.md` explains each.
  - **`test/`** — unit tests + the e2e suite (`test/e2e/`, also an npm workspace).
- **`docs/`** — the current truth: `requirements.md`, `architecture.md`, the user guide (`docs/guide/`), design records (`docs/design/`), and internal dev/test notes (`docs/dev/`).
