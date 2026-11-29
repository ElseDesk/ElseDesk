# End-to-end browser tests

These drive the **real product through a real browser** (system Chrome, via `@playwright/test`) against a **throwaway, isolated stack** — the tests that prove the thing a user actually sees: the desktop paints, shows icons, responds to clicks, keeps data encrypted, and locks. The map of the suite: [`docs/dev/e2e.md`](../../docs/dev/e2e.md).

**What's covered vs planned:** see [`SCENARIOS.md`](./SCENARIOS.md) — the living checklist.

## Run

```sh
npm run test:e2e                    # the LOCAL projects, both streamers
npm run test:e2e:vps                # the VPS projects (needs a box — see below)
npx playwright test -c test/e2e/playwright.config.ts --project=local-guacamole specs/daily.spec.ts  # one journey / one streamer
npx playwright show-report playwright-report   # open the last run's report (screenshots + traces)
```

The test matrix is **`{local, vps} × {guacamole, selkies}` = 4 projects** (`local-guacamole`, `local-selkies`, `vps-guacamole`, `vps-selkies`). Needs: Docker, Node 22, and **Google Chrome installed** (no browser is downloaded — we drive the system Chrome). `npm ci` installs the dev-only deps (`@playwright/test`, `tesseract.js`) — they live in this package (`@elsedesk/e2e`). One extra one-time step for the run **videos**: `npx playwright install ffmpeg` (a ~1 MB codec binary, not a browser; dev-only, never ships).

## Run against a real VPS

The `vps-*` projects run the SAME specs against a real box with the **real installer** over **real HTTPS** — catching real-host behaviour (kernel, FUSE/AppArmor) that Docker Desktop hides. Every stack command runs on the box over SSH **as root** (base64'd, so pipes/quotes survive). The `vps-*` projects only *exist* when `E2E_VPS_HOST` is set, so a plain `npm run test:e2e` never touches a box.

### Ephemeral box — create, test, destroy (recommended)

```sh
DRY_RUN=1 npm run test:e2e:vps:ephemeral   # validate perms + params — creates NOTHING
npm run test:e2e:vps:ephemeral             # create a t3.medium, install, run, then DELETE it
```

`scripts/release/e2e-vps.sh` creates a throwaway EC2 box, installs ElseDesk the honest way — puts the real self-contained installer on the box and runs it (self-extracts to `/opt/elsedesk`, runs `bootstrap.sh`; real Let's Encrypt HTTPS on `<ip-dashes>.sslip.io`). By default it builds the installer from your checkout (`make-installer.sh`) and copies it up; with `E2E_INSTALLER=release` the box downloads the latest release from the README's URL instead. Then it runs the vps project for that **one** streamer (the box installs one; `STREAMER=selkies` tests the other), and **always** deletes it — a shell `trap` on exit, *plus* an external age-based reaper (below) so a crash **or a hard-killed runner** can't leak a paid box. It uses your `aws` CLI creds; nothing is stored. Config (env → default): `AWS_PROFILE` (`E2E_AWS_PROFILE_NAME` — the dedicated narrow profile, never your default/ops creds), `STREAMER` (guacamole), `E2E_INSTALLER` (build — or release), `E2E_AWS_REGION` (eu-north-1), `E2E_AWS_KEY_NAME` (`E2E_KEY_PAIR_NAME`), `E2E_VPS_KEY` (`~/.ssh/E2E_SSH_KEY_FILE.pem`), `INSTANCE_TYPE` (t3.medium), `E2E_VOLUME_GB` (30).

**The orphan reaper — the leak backstop.** `scripts/release/e2e-vps-reap.sh` terminates a box if it carries this run's `gh-run-id` tag, or if it's older than `MAX_AGE_MIN` (default 120 — above the 45-min job timeout, so an age-based kill can never hit a live run or your local box). It's the guard the `trap` can't be: if the runner is hard-killed after the box exists but before teardown, the trap never fires — the reaper cleans up. We don't arm a shutdown *inside* the box (that in-box timer misfired on Ubuntu 26.04; see `docs/dev/ci.md`). In CI it runs as a `reap` job coupled to each weekly VPS run (`.github/workflows/weekly.yml`), on its own runner. By hand:

```sh
DRY_RUN=1 sh scripts/release/e2e-vps-reap.sh   # list what WOULD be reaped — terminates NOTHING
sh scripts/release/e2e-vps-reap.sh             # reap
```

It needs **no permissions beyond** what the ephemeral run already uses (`ec2:DescribeInstances` + `ec2:TerminateInstances`, both in the policy below).

**Least-privilege IAM.** Make a dedicated IAM user (not your main login) with only what the script calls, and **deny anything bigger than t3.medium**:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Sid": "Ec2ForEphemeralE2E", "Effect": "Allow",
      "Action": ["ec2:RunInstances","ec2:DescribeImages","ec2:DescribeInstances",
                 "ec2:DescribeInstanceStatus","ec2:GetConsoleOutput",
                 "ec2:CreateSecurityGroup","ec2:AuthorizeSecurityGroupIngress",
                 "ec2:DeleteSecurityGroup","ec2:CreateTags","ec2:TerminateInstances"],
      "Resource": "*", "Condition": { "StringEquals": { "ec2:Region": "eu-north-1" } } },
    { "Sid": "OnlyT3Medium", "Effect": "Deny", "Action": "ec2:RunInstances",
      "Resource": "arn:aws:ec2:*:*:instance/*",
      "Condition": { "StringNotEquals": { "ec2:InstanceType": "t3.medium" } } }
  ]
}
```

Validate with `DRY_RUN=1` (should say "allowed to launch a t3.medium"); confirm the cap with `INSTANCE_TYPE=t3.large DRY_RUN=1 npm run test:e2e:vps:ephemeral` — that should be **denied**. (IAM `RunInstances` conditions are fiddly, so check both.)

### Against a box you already have (manual)

```sh
# build the real self-contained installer, copy it up, run it — exactly what a user does. It
# self-extracts to /opt/elsedesk and runs bootstrap → a real Let's Encrypt cert. No rsync.
sh scripts/release/make-installer.sh /tmp/elsedesk-install.sh
scp /tmp/elsedesk-install.sh ubuntu@<ip>:/home/ubuntu/
ssh ubuntu@<ip> 'printf "PW\nPW\nDPW\nDPW\noff\n" \
  | sudo env PUBLIC_IP=<ip> NO_WATCHDOG=1 sh /home/ubuntu/elsedesk-install.sh'   # → https://<ip-dashes>.sslip.io

E2E_VPS_HOST=ubuntu@<ip> E2E_VPS_KEY=<key> E2E_VPS_PUBLIC_IP=<ip> npm run test:e2e:vps
```

Each spec resets the install to a clean baseline first (compose down keeping the cert → wipe data + creds → re-run setup → up), so the whole suite passes over real HTTPS. Add `E2E_NO_RECREATE=1` to use the install exactly as-is. `baseURL` is derived from the IP — no `E2E_BASE_URL` needed.

## Layout — "what" is separate from "how"

Three layers: **specs** (the journeys) → **pages/** (page objects — a root `app`, and the screens it hands you) → **mechanism/infra** (stack, screen).

```
specs/         the journeys — read top-to-bottom like a user story
lib/
  pages/       page objects — a root, and the screens reached THROUGH it:
    app.ts     the box in the browser; open() → the login; builds the others
    login.ts   the login page — enterPassword, signIn → Desktop, expectError/expectShown
    desktop.ts the desktop — expectPainted/expectText/click/matchIcons, openPanel → Panel
    panel.ts   the control panel — lock() → LoginPage; grows to the other buttons
  stack.ts     bring a stack up/down; the DETERMINISTIC truths (status, containers,
               the mount, ciphertext-on-disk) that the pixels can't show
  screen.ts    read the streamed pixels: OCR text, locate a word to click, non-blankness
  config.ts    passwords, the canary, the per-driver stacks; the typed project attributes
  fixtures.ts  injects `app` + the `streamer`/`target` attributes; derives baseURL
playwright.config.ts   the {local,vps} × {guacamole,selkies} matrix — one project per cell
```

The same scenarios run as separate Playwright projects across that matrix. A scenario reads like the flow — no `docker exec`, no OCR plumbing, no retry logic:

```ts
const login = await app.open();             // open the box → its login
const desktop = await login.signIn(ACCESS); // sign in → the desktop
await desktop.expectPainted();              // it's really painting
```

## Lifecycle

The full "why" is `SCENARIOS.md` §2. In short:

- **A wipe only between journeys (files); inside a journey, only what a user does.** A worker-scoped fixture builds the stack once (`Stack.up`); each file's `beforeAll` resets it to a clean baseline (`stack.reset(entrance)`) — the SAME cheap reset local and vps (stop desktop → wipe data + creds → re-run setup → `up`, no rebuild). That per-file reset is the **only** wipe. Inside a file the only state changes are ones the test is checking — a `restart()`, a `rerunSetup()`, a password change, a lock. So each file is independent (a red file = one broken journey) and destructive ones (duress) are safe.
- **Why not fewer resets:** a re-login costs about as much as a reset (~12s vs ~14s), so splitting a journey into many tiny resets saves nothing, and one giant flow would let a single failure hide the rest. Four journeys is the balance we chose.
- **Two file shapes.** A continuous session (log in once, act in order) is **one `test()` with `test.step`s** — it keeps the one browser page, so it logs in once. Independent operations that start fresh (daily's vps host-reboot) are **separate `test()`s sharing the file's one reset** — note a new `test()` gets a fresh browser page, so it re-logs-in (the worker stack survives; the browser session does not).
- The suite runs as the **{local,vps} × {guacamole,selkies}** matrix — one Playwright project per cell. Local projects use isolated `dev-up` stacks (`elsedesk-test-guac`/`-selkies`) that share one host port (8090) and run one at a time, so they never touch your dev stack; vps projects run against the real installed box. (A per-streamer CI split to run them in parallel is on the roadmap (`ROADMAP.md` → Testing & CI) — parked for now.)

## On OCR and determinism

OCR is **deterministic** — the same pixels give the same text every run. But it is *brittle*: a new theme/font/wallpaper may need a token adjusted, and two frames of the same desktop can read differently. It is also *timing-sensitive* (don't read mid-paint). We handle both by **polling each assertion** until it holds (`expect.poll`).

It reads in **sparse-text mode** (each bit of text is found on its own). The default mode reads the screen as one block of lines, like a book page. On a desktop it sometimes glues an icon and the label under it into one "line" and reads the pair as junk — so it misses a label that is plainly on screen.

`tesseract.js` (WASM, no native binary) gives us text **and** per-word coordinates, so we can also find a control and click it.

## Human review + snapshots

- Every run writes a **video** (`.webm`), a screenshot, and a full **trace** per test under `test-results/`, and an **HTML report** (`playwright-report/`) — so a person can *watch* the desktop being used, or scrub the trace, and catch something the asserts missed. (The video is the whole browser, including the streamed desktop canvas; needs the ffmpeg step above.)
- On a **failed** test we also attach **each stack container's logs** (`container-*.log`) to the report — so when the pixels look wrong (a black desktop, a missing panel) you can read WHY from the container's own output without re-running.
- **Icon/desktop snapshots** are wired via `desktop.matchIcons()` (`toHaveScreenshot()`): the baseline is auto-created on first run, compared after, and `--update-snapshots` regenerates. Baselines live in `specs/__screenshots__/`, **one per driver, shared across host OSes** (the desktop pixels come from the Linux container). A pixel tolerance absorbs the lossy stream. Brittle to theme/font changes, so treat it as a human-reviewed signal, not a hard gate.

## Honest limits

- **Both drivers pass** (guacamole + selkies). Selkies is still the experimental streamer, so keep an eye on it.
- OCR tokens (`File System`, `Applications`, a menu entry) will need adjusting if the desktop theme changes — deterministic, but brittle by design.
- These are **slow** (a full stack per journey). The **local** suite runs on **every PR** (both streamers, one job), as its own **required** check (skipped for docs-only PRs); the full suite incl. a real VPS runs **weekly**. The fast per-push gate is `npm test` (see `docs/dev/ci.md`).
