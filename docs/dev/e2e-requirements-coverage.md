# e2e coverage of the requirements

> ⚠️ **AI-generated document, not yet reviewed by a human maintainer.** Treat the mapping with care until this note is removed.

This maps every requirement (from `requirements.md`, plus the key security invariants from `architecture.md`) to the test that checks it. The goal: every requirement is verified — ideally by an **e2e test** (the truth the user sees in a real browser); where e2e can't or doesn't, we name the other way it is (or should be) verified.

The e2e suite is organised into **four journeys** — `daily` (a normal day, plus the box coming back on its own after a restart or a real host reboot), `duress` (the panic password), `reconfigure` (change the setup, keep the data), and `no-decoy` (the gate served at plain `/login`) — built around the two disasters we most fear: a **leak** (someone sees what they must not) and a **loss** (the user loses their real files). See `test/e2e/SCENARIOS.md` for the journeys and the disaster map; this doc is the requirement-by-requirement view of the same thing.

## How to read the tables

- **e2e** column — the browser suite in `test/e2e/`. **✅ + journey** = a step checks it today; **📋 + journey** = a planned step in that journey; **partial** = only incidental; **—** = nothing planned there. It is **slow** (a full stack per file), so it runs as its own CI job on **every PR** (both streamers) — separate from the fast `npm test` gate — plus a real-VPS run **weekly** (`weekly.yml`). Every journey runs on **both streamers** as two Playwright projects.
- **Other test** column — the non-e2e home: **chassis** (fast, no-browser, drives the real stack with `fetch` + `docker`), **unit** (millisecond logic), or **manual**. **—** = none named.
- **Notes** — caveats and specifics.

> Honesty note: the **chassis** and **unit** layers are still a **proposal** — most are not built yet. And a **📋** e2e step is planned, not
> written. So a filled cell here means "the right home for it is decided", not always "done".

## 1. Login & session

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| Access password unlocks the box and shows the desktop | ✅ daily | — | Every journey logs in this way. |
| Reload the tab → stay in the desktop, no second login | ✅ daily | — | |
| Bare URL `/` → stay in the desktop, no second login | ✅ daily | — | |
| A locked box bounces any desktop attempt back to login | ✅ daily | — | |
| A wrong password is rejected with a generic "wrong" error | 📋 daily | chassis | duress hits it incidentally (the rotated-away old password). Dedicated check → chassis. |
| After Lock or Sign out, the old session can't reach the desktop | ✅ daily (lock), 📋 daily (sign out) | — | |
| "Back to desktop" while running still lands on the desktop | — | — | Minor; not in a journey yet. Streamer-restart under a tab: dropped. |
| One session at a time: a new login supersedes the old | — | chassis / unit | Needs two browser contexts — not a natural e2e. |
| Login page is plain and unbranded | — | chassis (HTML/headers) / manual | |
| Strict security headers on every gate page + HSTS | — | chassis | |
| Passwords stored only as slow scrypt hashes | — | unit / chassis | |

## 2. The desktop renders and is usable

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| The desktop really paints (a live, non-blank canvas) | ✅ daily | — | Also duress / reconfigure reach it. |
| Standard desktop icons are visible ("File System", "Home") | ✅ daily | — | Read back by OCR. |
| The desktop matches a saved icon snapshot | ✅ daily | — | Tolerant of the lossy stream; a **human-reviewed** signal, not a hard gate. |
| The desktop responds to a click (Applications opens a menu) | ✅ daily | — | Click sent through the canvas. |
| A file in the home shows up on the desktop | ✅ daily, duress | — | Dropped in the container, not uploaded from the browser. |
| A **real app** opens and runs (terminal / file manager) | 📋 daily | — | "Open a real app, a window appears." |
| Works in a **desktop browser** | ✅ (Chrome) | manual (Firefox) | The suite drives Chrome; Firefox is not run. |
| **File transfer from the browser** (drag-drop / SFTP) lands | 📋 daily | manual | Browser upload. |
| The preinstalled **web browser** opens a site in the desktop | — | manual | |
| An installed app (`proot-apps`) survives a restart | — | manual / roadmap | Verifying the documented install path on a real box is a roadmap item. |

## 3. Encryption at rest

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| User content is **ciphertext on disk, never plaintext** | ✅ daily | — | Canary readable in the mount, absent from the cipher dir. One canary file. |
| Ciphertext **persists after a lock**, still no plaintext | ✅ daily | — | |
| Before the first login the box sits **locked** (disk = ciphertext) | ✅ daily | — | Starts locked. |
| The password is **required** to unlock the disk | ✅ daily | — | Locked until a valid login. |
| The **full leak sweep** (profile, downloads, /tmp, /run, swap, logs) | — | chassis / manual | `docs/design/disk-at-rest.md`. |
| The key is **derived from the typed password**, not stored | — | unit / chassis | duress proves it indirectly (§4). |

## 4. Duress (self-destruct)

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| The **duress password wipes the real data** | ✅ duress | — | Old file gone; its plaintext nowhere in the new mount. |
| Duress boots into a **normal-looking empty desktop** | ✅ duress | — | Fresh desktop paints; `/config/Desktop` empty. |
| Duress **rotates the password** (old access stops working) | ✅ duress | — | |
| A second duress login does **not re-wipe** (ex-duress = the new access pw) | 📋 duress | — | Proves you're not left in a broken half-state. |
| You can **change the password** in the post-duress box | 📋 duress | — | The innocent box is fully usable (see also §5). |
| **No "a wipe happened" signal** (status / logs / `creds.json` identical) | — | chassis + unit | The crown-jewel invariant — worth a machine checking on every run. |
| Timing is **near-identical** to a normal login (~1 s) | — | chassis | |
| `creds.json` holds **exactly two hashes** after a wipe | — | chassis / unit | |
| Duress is **optional/skippable**, file byte-identical either way | — | unit / chassis | |

## 5. Lock and the control panel

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| **Graceful Lock**: locks, signs out to login, ciphertext intact | ✅ daily, duress | — | |
| **Lock immediately** (emergency hard stop) | 📋 daily | — | |
| **Sign out**: desktop keeps running; signing back in resumes | 📋 daily | — | Sign-out ≠ lock. |
| **Restart desktop**: desktop bounces, files kept | 📋 daily | chassis | |
| **Restart everything**: the recovery button; ends locked | 📋 daily | chassis | |
| **Change password** (both slots; wrong current rejected) | 📋 reconfigure | chassis + unit | Button flow + data-survives e2e; deep hash/rotation logic → chassis. |
| Panel **loads even when the desktop is frozen**, Restart everything recovers | — | chassis / manual | Needs a fork bomb. |
| A **failed lock is loud** (red notice, never a silent sign-out) | — | chassis / manual | |
| A **dead ops is visible** ("not responding" within ~15 s) | — | chassis / manual | |
| **Emergency button jumps the queue** (Lock immediately) | — | unit / chassis | |
| The panel **shows status** (state, disk, uptime, streamer, age) | — | chassis / manual | Specs read `status.json` directly, not the panel HTML. |
| **Host-freeze protection** (memory cap, pids limit, watchdog) | — | manual / chassis | |
| "Back to desktop" / "Refresh" links work | — | — | Minor. |

## 6. Setup / install / HTTPS

> Shown by running the **same suite against a real VPS with the real installer** — weekly and
> on-demand (costs cents). A green suite means it works end to end; there is no dedicated
> "install ok" assertion. Local runs use `dev-up`, which skips the installer.

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| A **real install** brings the stack up on a fresh Ubuntu box | ✅ VPS on-demand | — | `bootstrap.sh`: Docker + FUSE self-test + stack up. |
| **Real HTTPS** — valid Let's Encrypt cert on `<ip>.sslip.io` | ✅ daily over HTTPS | — | VPS on-demand; Chrome validates the cert (no `-k`). |
| The **decoy entrance** hides the gate behind a secret path | ✅ reconfigure | — | `/<word>/login` in; `/` and `/login` are blank 404s. |
| **Idempotent re-run** of setup (data + secrets survive; new pw refused) | 📋 reconfigure | chassis | |
| Host **capability self-test** stops early if FUSE can't mount | — | manual / chassis | Run by the installer, not a spec. |
| Passwords prompted **interactively and hidden** | — | unit (piped-stdin CLI) / manual | |
| the removal recipe removes everything | — | manual / chassis | |
| **Self-contained installer** (one script, embedded source, curl+tar) | — | manual | |
| Setup **warns about swap**, sets the memory cap + watchdog | — | manual / chassis | |

## 7. Rate limiting

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| A burst of wrong passwords is **throttled** (6th → wait; long lockout) | — | chassis | |

## 8. Comes up locked / reboot

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| The box **comes up locked after a restart**, needs the password again | ✅ daily | — | Restarts the stack. |
| The **old session does not survive** a restart (bounced to login) | ✅ daily | — | |
| Comes up locked after a **real HOST reboot** | ✅ daily | — | VPS on-demand; the box comes back automatically, locked. |
| Your **data is still there** after a restart / reboot | 📋 daily | — | Unlock after → the file survived. |
| The **watchdog** reboots a truly hung host; it comes back locked | — | manual | |

## 9. Backup / restore

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| the backup recipe copies the **ciphertext** (with the wrapped key) | — | chassis / manual | |
| **Restore** onto a fresh box → data opens with the same password | — | chassis / manual | |

## 10. Streamer swap

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| **Both streamers work** (Guacamole + Selkies) | ✅ whole suite ×2 | — | Two Playwright projects; both baselines exist. |
| **Swapping** the streamer keeps all apps and data (same home, UID) | 📋 reconfigure | chassis / manual | Re-run setup with a new streamer → the data stays. |

## 11. Security invariants (the split, the mailbox)

| Requirement | e2e (which) | Other test | Notes |
|---|---|---|---|
| The web-facing **gate has no power** (no Docker socket, no `/dev/fuse`, `cap_drop: ALL`) | — | manual (`docker inspect`) / chassis | The gate↔ops split. |
| The **mailbox** is the only bridge (RAM files; ops has no network listener) | — | manual / chassis | |
| Ops **re-derives** access-vs-duress from its own hashes, never trusts the gate | — | unit / chassis | |

## Not covered by e2e (yet) — the short list

Each has **no e2e step today**; the named layer is where it belongs.

- **Planned e2e** (a 📋 step above, not yet written): wrong-password, open-a-real-app, browser file-transfer, sign-out-resume, lock-immediately, restart-desktop / restart-everything, change-password-keeps-data, idempotent-setup-rerun, streamer-swap-keeps-data, data-survives-restart, the ex-duress-becomes-main duress follow-on.
- **No-wipe-signal duress invariant** (status / logs / `creds.json` identical) → chassis + unit. *(The scariest path — worth a machine checking it on every run.)*
- **Rate limiting**, **one-session-at-a-time**, **security headers + HSTS**, **scrypt-only hashes** → chassis / unit.
- **Panel resilience** (loads when frozen; "ops not responding"; a failed lock is loud) → chassis / manual.
- **Full ciphertext sweep** (all leak paths, not one canary) → `docs/design/disk-at-rest.md` / chassis / manual.
- **Backup → restore** → chassis / manual.
- **removal**, **hidden password prompts**, **self-contained installer**, **swap warning / watchdog**, **host self-test** → manual / chassis / unit.
- **The gate↔ops split** and the **mailbox** invariants → manual (`docker inspect`) / chassis.
- **Firefox** (the suite runs Chrome only) and the **app-install path** → manual.

## Closing note

The aim is to drive the empty cells to ✅. For each `—` (or 📋) in the e2e column, the maintainers pick:

1. **write the e2e step** (best when it is the truth the user sees in the browser), or
2. **verify another way** — a chassis test, a unit test, or a documented manual check.

Keep this doc in step with `test/e2e/SCENARIOS.md` and the **Check:** lines in `requirements.md` as scenarios land.
