# Requirements — what ElseDesk does and promises

This file is the **WHAT**: every feature, every security promise, every honest limit. If it's not here, ElseDesk doesn't promise it. How it's built lives in [`architecture.md`](architecture.md).

Every claim ends with a **Check** — a concrete way to see it's true, so "works" is a fact, not a feeling. Most checks run automatically in the e2e suite ([which check runs where](dev/e2e-requirements-coverage.md)); the rest are manual recipes.

## The promise

A non-technical person gets their own Linux desktop in the cloud, opened in any **desktop browser** behind a password. Everything they keep is **encrypted at rest**. A second **duress password** instantly destroys the data and shows an innocent empty desktop. They can keep it running — restart a stuck desktop, change the password, back up — **without ever using SSH**.

What ElseDesk sells is **deniability against in-the-moment coercion**: someone who forces you to log in sees an ordinary empty machine, and a seized or rebooted box reveals nothing without the password. It does **not** protect against forensic disk analysis — that and every other limit is spelled out in [`SECURITY.md`](../SECURITY.md).

## 1. The desktop

- One desktop flavor: **Ubuntu + XFCE** (a light, normal-looking Linux desktop).
- Reached in a **desktop browser**. No native app. Phones may work by accident; not tested, not promised.
- Preinstalled and working: a **web browser**, a **file manager**, a **terminal**.
- The user installs more apps **inside the desktop**, into the **encrypted home** — so apps survive restarts, upgrades, and a streamer swap, and their names never touch the host disk. The guide documents the ways that work today (`proot-apps` and portable apps; `apt install` lasts only until the next lock — the OS is disposable by design). A friendlier app store (Flatpak) is on the roadmap.
- **Check:** open the desktop in Chrome and Firefox; browse a website; open the file manager and terminal; install an app the way the guide says; Restart desktop from the panel; the app is still there — and its name appears nowhere on the host disk outside the encrypted folder.

## 2. The streamer (how the screen reaches the browser)

- The streamer is a **swappable module**. Two are included, both usable:
  - **Guacamole** — the **default**. It relays the desktop over RDP (a standard remote-desktop protocol) and draws it in the browser. Near-zero idle CPU, mature, and its browser-facing parts run with no internet access.
  - **Selkies** — experimental, included so people can compare in real use.
- The default is **provisional**: the long-term default gets picked after alpha/beta testing on real networks.
- Swapping the streamer **keeps all apps and data** (same home volume, same user id).
- **File transfer works** on the default streamer: drag a file from your computer into the browser and it lands on the desktop (`~/Desktop`); downloads work the other way.
- **Check:** run each streamer; log in; the desktop renders and responds. Swap the streamer; files created before the swap are still there. Drag a file in; it appears on the desktop.

## 3. The gate (our password screen)

- One **plain, unbranded** login page — no product name, no logo, nothing to Google. One password field.
- **Access password** → unlock and show the desktop. **Duress password** → destroy and show an empty desktop (§5), with **no "are you sure?"**.
- A **hidden entrance** (the decoy front), **on by default**: the login and panel live under a secret word chosen at setup (`https://…/<word>/login`), and every other path — including `/` — returns one blank page. A scanner sees an empty web server, not ElseDesk. Turning it off (for a box already private behind a tunnel/VPN) is an explicit choice at setup. Design and limits: [`design/decoy-front.md`](design/decoy-front.md).
- The user must **never see any other login** — not the streamer's own login, not on a reload, not on a typed bare `/`, not after a reboot. The gate is the only door.
- **Sessions last from login to logout.** No idle timer. A session ends on **Sign out** or **Lock** (which also locks the disk); closing the browser normally drops it too, but a browser set to "continue where you left off" can restore it — **Lock is the guarantee**. One session at a time: a new login supersedes the old one.
- **Rate-limiting** on login (brute-force defense), per client IP.
- Standard **security headers** on every gate page (strict CSP, no-frame, no-referrer, no-store); HSTS at the front door.
- Passwords are stored **only as slow hashes** (memory-hard scrypt, built into Node), never plaintext. The data-encryption key is derived from the password the user *types*, not from anything stored on the box.
- **Check:** wrong password → generic error; 6th rapid failure → throttled with a wait; reload / bare `/` / back-to-desktop / streamer-container restart → desktop, never a second login; view-source of the login page shows no product hint; sign out → next request lands on the login page while the desktop keeps running; with the decoy on, `/login` and any random path return the same blank page.

## 4. Encryption at rest

- The **data volume is encrypted** (gocryptfs), key derived from the **access password**. On disk: ciphertext plus one wrapped key file. Nothing on the box can unlock it by itself.
- **Unlock happens at login.** Before that — and after every host or container reboot — the box sits **locked**: the disk is unreadable ciphertext.
- **No plaintext around the volume:**
  - `/tmp` and `/run` in the desktop are **tmpfs** (RAM only).
  - **Host swap**: none needed (the desktop's memory is capped below host RAM); setup warns if swap is on and prints the command to disable it.
  - **Logs**: chassis logs are size-capped and free of session content; the desktop's own log is hard-capped (512 KB).
  - **User content never lands outside the home** — browser profile, downloads, documents all go into the encrypted volume (measured; see [`design/disk-at-rest.md`](design/disk-at-rest.md)).
  - The desktop's **writable layer** (container scratch space) is the known exception: it carries usage *traces* — not user files — unencrypted until lock/destruct deletes it. Accepted for alpha, disclosed in [`SECURITY.md`](../SECURITY.md); the fix (a read-only desktop) is on the roadmap, before real use.
- **Backups are ciphertext by construction**: the backup recipe in the guide copies the encrypted folder with its wrapped key file — safe to store anywhere untrusted.
- **Check:** while unlocked, grep the host disk for a canary string saved in the desktop's home → ciphertext only. Reboot the host → the box comes up locked, asks for the password. Restore a backup onto a fresh box → the data opens with the same password.

## 5. Self-destruct (duress)

- Typing the **duress password** at the normal login does three things, in order: **destroys the real key** (the data is garbage from that instant, unrecoverable), creates a **fresh empty volume** keyed to the duress password, and opens a **normal-looking empty desktop**.
- The duress password **becomes the new access password**: typing it again just opens the same empty desktop. The old access password stops working.
- **Instant, irreversible, no confirmation.** Every visible screen matches a normal login, and the timing is near-identical (the one-second detail is disclosed in `SECURITY.md`).
- The **panel works** in a duress session and leaks no "a wipe happened" signal — no state, no timestamp, no history, identical logs.
- **Duress is optional but recommended.** Setup lets the user skip it; the stored file looks byte-for-byte the same either way, so even skipping is invisible. It can be added later from the panel.
- **Check:** plant a file; log in with the duress password; an empty desktop appears in normal login time; the file and the old password are gone for good; the panel shows a normal status; the credentials file still holds exactly two hashes; ops logs show the same lines as a normal login.

## 6. The panel — manage it without SSH

- An authenticated **status + control panel** at `<entrance>/panel`, served by the gate — it loads even when the desktop is frozen. Works in both an access and a duress session.
- **Shows:** the desktop state (Locked / Starting / Running / a red error), host disk free, and uptime. When the desktop image is over a month old it adds a "consider updating" note (computed locally from the image's build date — no phone-home).
- **Buttons:**
  - **Lock** — apps close, volume unmounts. **Lock immediately** — the emergency hard stop.
  - **Sign out** — end the session; the desktop keeps running for next login.
  - **Restart desktop** — bounce a misbehaving desktop, files kept.
  - **Restart everything** — the "off and on again": lock + restart the streamer; sign in again for a fully fresh stack.
  - **Change password** — access or duress; requires the current access password.
- **A failed lock is loud.** Lock waits for ops' answer and signs you out only once the volume is really sealed; ops escalates (kill, then force-unmount) before ever reporting failure. On failure the panel stays, red, with the next step — power the server off if all else fails. Never a silent fail-open.
- **Every command answers.** Each action ends in something visible: a result, an auto-refreshing status, or a red error banner. If ops itself dies, the panel says "not responding" (with the power-off advice) instead of showing stale data.
- **The emergency button jumps the queue.** Lock immediately skips a queued restart it makes pointless — never a pending login or password change (a duress login must keep its wipe). The only wait left is the one command already running.
- **Host-freeze protection:** a hard **memory cap** on the desktop, a **pids limit**, lower CPU priority than the chassis, and a **systemd watchdog** so a truly hung host reboots itself — and comes back **locked**. (No disk quota yet — see `SECURITY.md`.)
- **Check:** freeze the desktop (fork bomb) → the panel still loads → Restart everything brings the desktop back with data intact. Change the access password; the old one stops working. A lock that cannot complete shows a red notice — never a silent sign-out over an unlocked volume. Stop ops → the panel says "not responding" within ~15 s. Press Restart desktop then Lock immediately → the lock does not wait for the queued restart.

## 7. Setup — easy for non-technical people

- **One golden path:** one command on a fresh **Ubuntu 26.04 LTS VPS**.
  - **Why only 26.04:** it's the newest LTS (security updates until 2031), it's the one version we test, and the experimental Selkies engine needs it (black screen on a stock 24.04).
  - **Other Linux, older Ubuntu included, may work.** Setup prints the detected OS and warns when it's untested — a note, not a stop.
  - **It must be a normal virtual machine** (any KVM VPS). The shared-kernel "container" VPS (OpenVZ/Virtuozzo/LXC) some cheap hosts sell has no FUSE and is refused at step 0.
- **The host proves itself before anything matters.** Setup runs a **self-test** — a throwaway encrypted mount, no real data — so a host that can't run the encrypted volume (no FUSE, a blocking security policy) fails immediately with plain advice, not mysteriously after the passwords are set.
- **Passwords are typed interactively, hidden** — never on the command line, never in shell history. Duress may be skipped (blank).
- **The secret entrance** is offered with a generated suggestion (Enter accepts; or reroll, type your own, or turn it off).
- Setup installs Docker if missing, sets the memory cap and watchdog, warns about swap, builds **everything from readable source** on the box (`docker compose build` — no prebuilt binaries of ours), starts the stack, and prints the full web address.
- **HTTPS by default, no signup:** with a domain → Let's Encrypt; with no domain → an address derived from the server's IP (sslip.io) with a real certificate, automatically. Self-signed as a last resort; plain-HTTP local mode only as an explicit choice.
- **A re-run is safe and is the update path.** It stops the stack, rebuilds, and starts fresh — **data and secrets are kept**. A re-run can never change the access password (that password *is* the encryption key): a different one is refused with a message pointing to the panel (safe change) or a wipe (fresh start).
- **Updates are manual.** Nothing updates or reboots itself. Re-run the installer, then Restart everything from the panel. Host security patches: opt-in unattended upgrades, never auto-reboot.
- **Backing up and removing are copy-paste recipes in the guide**: backup saves the encrypted folder (ciphertext — safe to store anywhere); removal stops the stack and deletes its files. Honest note: removal leaves the built images and the host config files setup wrote (the watchdog file; two more if auto-updates were turned on) — traces that carry the product's name. A one-command removal that clears every trace is on the roadmap.
- The installer is one **self-contained script** — it embeds the source, so the box needs only `curl` and `tar`, no git and no accounts.
- **Check:** fresh Ubuntu 26.04 VPS, one command, two passwords → the printed HTTPS address works from another machine. Re-run → data intact. The removal recipe → gone.

## 8. The project itself

- **License:** AGPL-3.0-or-later — use, study, change freely; run a modified network service and you must offer its source.
- **`SECURITY.md`** states the threat model and every honest gap plainly, and stays current with the build.
- **README + guide** a non-technical person can follow to a working, safely used desktop.
- **Security reporting works**: privately, via email or GitHub's private vulnerability reporting — never a public issue.
- **Check:** a stranger can install from the README alone; a report sent by `SECURITY.md`'s route arrives privately.

## What ElseDesk deliberately is not

No multi-user, no phone/touch support, no native app, no GPU, no app store yet, no 2FA yet, no web setup wizard, and only one OS flavor. Some of these are planned — see [`ROADMAP.md`](../ROADMAP.md); the rest are out of scope on purpose (the product stays small enough to audit).

## Honest limits

The limits are **part of the requirements**: shipping ElseDesk means disclosing them, plainly, where users will read them. The canonical list — coercion-not-forensics, the public server address, traces outside the home, backups outliving the wipe, and the rest — lives in [`SECURITY.md`](../SECURITY.md), with the everyday-words version in the [guide](guide/safety.md).
