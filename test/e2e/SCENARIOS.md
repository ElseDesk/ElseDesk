# The e2e test scenarios, in plain words

This is the plain-English mirror of the ElseDesk end-to-end (e2e) test suite: what each **journey** does, the setup it needs, and its status. It is the one scenario doc. The [`README.md`](./README.md) next to it covers the *mechanics* (how to run, the page objects, OCR, snapshots); this doc is the *scenarios*.

Every journey runs on **both streamers** (Guacamole + Selkies) as two Playwright projects.

**Status:** ✅ done · 📋 planned. "Done" means the step exists and passes on **both** streamers. _(chassis)_ / _(unit)_ / _(manual)_ next to an item means it is better checked by a faster non-browser test, not by the browser.

Words we use a lot:
- **Stack** — all the containers together (Caddy, gate, ops, desktop, streamer). One stack = one box.
- **Streamer** — the piece that sends the desktop to the browser: **Guacamole** (default) / **Selkies**.
- **OCR** — reading text out of a picture. The desktop is just pixels, so we OCR the screen.
- **Canary** — a marker file (+ marker text) we plant on purpose, then look for.
- **Plaintext / ciphertext** — readable data / the same data encrypted (scrambled).
- **Access / duress password** — the normal password / the panic password that wipes the real data and shows an empty, innocent desktop.
- **Entrance** — how you reach the gate. Default (real install) hides it behind a secret word: `/<word>/login`, and every other path is a blank 404. Matching that, our local test stacks install **decoy-on by default** (a known secret word); one special test (`no-decoy.spec.ts`) installs with the entrance **off** (plain `/login`). VPS runs are no-decoy for now — decoy-on-vps is a roadmap item.

---

## 1. Why these scenarios — the two disasters

The suite is built around the two things that would be **disastrous** for a real user. Every journey below exists to guard one or more of these. Rows marked _(chassis/unit/manual)_ are ones a browser test can't own; the rest point to the journey that guards them.

### A LEAK — someone sees what they must not

| Disaster | Guarded by |
|---|---|
| Plaintext on disk | **daily** (encrypted at rest ✅); full sweep _(chassis)_ |
| The desktop is reachable without the password | **daily** (starts locked ✅, wrong pw refused ✅, locked bounces ✅, comes up locked after a restart ✅) |
| Duress data is still recoverable | **duress** (old file gone + old pw dead ✅); ciphertext truly unrecoverable _(chassis)_ |
| A wipe is *detectable* by a captor | _(chassis)_ — logs / status / timing / creds shape; not e2e |
| The decoy leaks the real gate | **reconfigure** (decoy entrance ✅) |
| The key is stored on the box / derivable without the password | _(unit / chassis)_ — duress hints at it indirectly |
| A forged / stale session grants access | **daily** (old session dead after a restart ✅; poisoned storage 📋) |
| Re-running setup with a new password *takes over* the box | **reconfigure** (a different password is refused 📋) |

### A LOSS — the user loses their real files

| Disaster | Guarded by |
|---|---|
| Re-running setup wipes data | **reconfigure** (re-run unchanged → data stays ✅) |
| **Changing the streamer wipes data** | **reconfigure** (new driver → data stays 📋) |
| Changing the entrance/prefix wipes data | **reconfigure** (change prefix → data stays 📋) |
| Changing the password loses data (key not re-wrapped) | **reconfigure** (change pw → data stays ✅) |
| A restart / reboot loses data | **daily** (unlock after a restart → data stays ✅; host reboot ✅ vps) |
| Lock corrupts / drops data | **daily** (data survives lock→unlock 📋) |
| The **access** password accidentally wipes | **daily** (normal logins keep data) + **duress** (only the duress pw wipes ✅) |
| The post-duress box is unusable / you're stuck | **duress** (ex-duress becomes the main pw 📋) |
| Backup / restore loses data | _(chassis / manual)_ |

The **bold** row is the likeliest to still be fragile — its test isn't written yet, and writing it may well find a bug. That is the point. (The other two data-loss guards — re-run keeps data, change-password keeps data — are written and green.)

---

## 2. Lifecycle — a wipe only between journeys; inside, only what a user does

The suite is grouped into **journeys** (files). Each journey is a real user story, run top to bottom. The rule that keeps it honest and cheap:

> **A wipe happens only *between* journeys. Inside a journey, the only state changes are ones a
> real user causes — a restart, a re-run of the installer, a password change, a lock — and each one
> is itself under test.**

So there is exactly **one full reset per file**, and it is the only "clean-up". Everything inside a file is a step the test is actually checking. Why grouped this way (the trade we chose):

- **Independence where it matters, sharing where it's honest.** Each file starts from its own clean baseline, so a red file points at one journey. Inside a file the steps share that baseline and run in order — a real day *is* a sequence (unlock → use → lock), so ordering is the point, not a compromise. We do **not** chase a smaller number of resets than this: a re-login costs about the same as a reset (both ~10–15s), so splitting a journey into many tiny resets would save nothing, and merging *everything* into one giant flow would make a single failure hide the rest. Four journeys is the balance.
- **The cost we pay, named.** A journey is one `test()`, so if a step fails the rest of that journey is skipped, and the run report shows one line per journey (not per assertion). The full trace and video still show every step. That's the price of a shared baseline; we take it for the honesty of "one file = one clean start".

**How it runs.** A worker-scoped fixture builds the stack **once** per project (`Stack.up` — locally a `dev-up`, on a vps the bootstrapped install). Each file's `beforeAll` then resets it to a clean baseline with `stack.reset(entrance)`: stop the desktop → wipe data + creds → re-run setup → `up`, **no rebuild**. Fresh creds + clean data per file, the SAME cheap reset local and vps. `ELSEDESK_STACK` names each stack so the two streamers never collide; the vps reset keeps the real Let's Encrypt cert.

What happens *inside* a file, by cost (all cheaper than a rebuild, none of them a wipe):

| Move | What it does | ~time | Used by |
|---|---|---|---|
| **restart** | `compose down` + `up` — comes up **locked** (this IS the "comes up locked" path) | ~15–20s | daily (restart), reconfigure (after a password change) |
| **re-run setup** | re-run the installer into the existing volumes — no wipe | ~20–25s | reconfigure (rerun-keeps-data) |
| **reboot host** | a real `reboot` of the whole VPS (vps only) | minutes | daily (host-reboot test) |

- **Two file shapes.** A **continuous session** (log in once, do things in order) is **one `test()` with `test.step`s** — it keeps the one browser page, so it logs in once. **Independent operations** that each start fresh (daily's host-reboot, which re-logs in) are **separate `test()`s sharing the file's one reset** — remembering that a new `test()` gets a fresh browser page, so it logs in again (a reset is worker-scoped and survives; the browser session is not).
- **Front-door readiness (the TLS race):** a reset/restart drops Caddy (the TLS front door) and brings it back, but we wait for the desktop by **watching the screen**, not for Caddy. So the **first** navigation can beat Caddy to the handshake and fail transiently (`net::ERR_SSL_PROTOCOL_ERROR`, a REFUSED/RESET, or Chrome's error page after a full restart). So the first navigation goes through `gotoThroughFrontDoor()` (`lib/nav.ts`): a **narrow**, **short-bounded** retry of **only** those transient transport symptoms, so a real/persistent failure still surfaces fast.

In short, the measured trade-off behind this shape: a reset costs about the same as a re-login (~14 s vs ~12 s), so grouping specs into journeys — not skipping resets inside them — is where the real time went; and a wipe *between* journeys is what keeps a destructive journey (duress) from ever poisoning the next one.

---

## 3. The journeys

Every step is tagged ✅ done / 📋 planned. Done + planned are described the same way.

### 3.1 `daily.spec.ts` — "a normal day at the desk"
The everyday journey as one continuous session, plus the promise the box keeps: it is always there, always locked until you unlock it, and your data survives. **Guards:** plaintext-on-disk, no-access-without-password, stale-token, restart-loses-data, lock-loses-data, access-never-wipes. **Setup:** its own clean locked baseline (so "starts locked" + the at-rest sweep are honest).
- ✅ the box **starts locked** (status locked, no desktop container, home not mounted) and a **wrong password is refused** — it stays on the login, not unlocked
- ✅ the **access password unlocks** it → the desktop **paints** (a live, non-blank canvas)
- ✅ the standard **icons are visible** (File System, Home) and **match the saved snapshot**
- ✅ a **file we create shows up** on the desktop (read back off the pixels)
- ✅ that file is **encrypted at rest** (readable in the mount, absent from the on-disk cipher)
- ✅ **open a menu** — click Applications, a menu entry appears
- ✅ a **reload / the bare URL** keeps you in the desktop — no second login
- ✅ a **restart brings it back locked** — the old session is dead, `/` bounces to login — **and the data survives** (unlock again → the file is still there)
- ✅ **Lock** secures everything — status locked, ciphertext persists, `/` bounces to login
- ✅ (VPS only) a **real host reboot** → the desktop comes back **automatically**, locked, and the data survives (skips unless `E2E_VPS_HOST` is set)
- 📋 **open a real app** — click through to a Terminal, a window appears
- 📋 a **file uploaded from the browser** lands on the desktop
- 📋 a **poisoned browser token** doesn't break the desktop (it still renders)
- 📋 **data survives lock → unlock** (make a file, lock, unlock, it's still there)
- 📋 **Lock immediately** (emergency) — locks now, without waiting for apps to close
- 📋 the panel's **restart desktop** / **restart everything** buttons

### 3.2 `duress.spec.ts` — "the panic password"
The crown-jewel security feature. **Guards:** duress-recoverable, access-never-wipes, post-duress-stuck. **Its own baseline — never shared:** it wipes data **and** rotates the password (the old access password dies), so a later journey sharing its box would be lying.
- ✅ **set up** — log in (access), drop the canary, **confirm it's on screen**, lock
- ✅ **duress login → a fresh empty desktop** — the old file is gone and its plaintext is nowhere
- ✅ the **old access password is dead** (a generic "wrong" error — duress rotated it away)
- ✅ a **second login with the ex-duress password does NOT re-wipe** — make a new file, lock, log in again → it's still there (the ex-duress password is now a normal access password)
- 📋 you can **change the password** in the innocent box → it works (you are not stuck)

### 3.3 `reconfigure.spec.ts` — "change the setup, keep the data"
The biggest data-loss risk in the product, plus the confidentiality of the entrance. One journey: the decoy hides the gate, then the two setup changes a user actually does — re-run the installer, change the password — each keep the data. **Guards:** decoy-leaks-gate, setup-rerun, password-change (keeps data), and planned: driver-swap, entrance-change, setup-takeover. **Setup:** its own clean baseline at the project's entrance (decoy on locally). Drops a file, then reconfigures and checks it survived. Change-password runs **last** (it rotates the access password).
- ✅ **decoy entrance** (local only — decoy-on-vps is a roadmap item) — `/<word>/login` is the only way in; `/login` and `/` are blank 404s
- ✅ **re-run setup unchanged** → the data stays, the desktop still works
- ✅ **change the password** (from the panel) → old dead, new works, the data stays
- 📋 **re-run setup with a different password** → **refused**; creds + data untouched
- 📋 **re-run setup with a different streamer** → the data stays, the desktop works on the new one
- 📋 **re-run setup changing the entrance** (off→prefix / prefix→new) → old path 404s, new secret path works, the data stays

### 3.4 `no-decoy.spec.ts` — "the entrance turned off"
The opt-out case (`GATE_BASE=""`): the rest of the suite runs decoy-on (the shipped default); this one installs with the entrance **off** and checks the gate then serves normally. **Guards:** no-hidden-404s-when-off. **Setup:** a **different install** (entrance off), so it gets its own Playwright worker + build; the vps projects also run no-decoy, so they map to this shape.
- ✅ the plain **`/login` serves the sign-in** (not a blank 404)
- ✅ **signing in reaches the desktop**

---

## Not doing (for now)

- **Restart the streamer under an open tab** — dropped: low value for the cost.
