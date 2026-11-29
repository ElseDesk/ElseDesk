# Roadmap

What comes after this alpha, roughly in order. The product itself is [`docs/requirements.md`](docs/requirements.md); the currently accepted gaps are listed in [`SECURITY.md`](SECURITY.md) ("Known gaps"). An item here is intent, not a promise — plans move as we learn.

## Up next

- **Bring back the weekly test on a real server.** The workflow is there but switched off.
- **Check every dependency, pin the newest safe versions, and settle on Ubuntu 26.04.**
  - Check everything we pin for known vulnerabilities: npm packages, base images, apt packages, GitHub Actions. Bump each to its newest safe version, then run the full test suite.
  - Use Ubuntu 26.04 in CI (GitHub's `ubuntu-26.04` runner, which also lets us drop the userns sysctl workaround), on the e2e servers, and in the guide.
  - Decide first whether 24.04 servers stay supported: 24.04 gets security updates until 2029, but Selkies renders black on a stock 24.04 host today (Guacamole is fine).
  - Today's automated coverage is uneven: Guacamole is tested on 24.04, Selkies on 26.04, and 22.04 not at all. Make the guide's and setup's "tested" list match what we actually test.

## Before anyone relies on ElseDesk

These gate "real use". Until they're done, treat ElseDesk as a demo.

- 🔒 **Independent security audit.** Also on the auditor's table: re-examine the gate↔ops mailbox channel (the reasoning it must beat: `docs/architecture.md` §3).
- **Field test from a censored network.** ElseDesk must work for people behind national internet filters. Rent a VPS in a normal jurisdiction, use it through a filtered connection for real, measure the feel, fix what breaks.
- **Rate-limit the change-password form.** Login is rate-limited; this form isn't yet — a stolen session cookie would allow unthrottled password guessing there. Small, defined fix (mirror the login limiter).
- **Equalize login timing when the credentials file is broken.** A half-installed box answers a login noticeably faster than a healthy one — a fingerprint of that state (never of a password). Small fix; needs its own error handling so a hash error can't turn into a crash.
- **Never route a login into an un-wiped desktop.** A login — duress included — is a queued command; if ops is down at that exact moment the command can be lost, the gate stops waiting after two minutes, and the browser can land back in the real desktop. Disclosed in `SECURITY.md`.
- **Keep login available under many-address guessing.** The guess limit is per address and nothing caps the total checking work, so enough addresses can keep the password checker saturated — login, duress included, stops working while it lasts. Disclosed in `SECURITY.md`. (The limiter's memory cap is part of the same weakness: past 10 000 tracked addresses the oldest records are evicted, lockouts included.)
- **Require a session to sign out.** Today the sign-out request works without one, so anyone who knows the entrance can end your session again and again — you can't stay signed in while it lasts. Nothing is unlocked or read. One-line fix in the gate; disclosed in `SECURITY.md`.
- **Refuse a new password that equals the other one.** Setup already refuses a duress password equal to the access one; the panel's Change password doesn't yet — set them equal and duress silently stops working (typing it just unlocks the real desktop). Small check in ops; disclosed in `SECURITY.md`.
- **Make the duress wipe survive an immediate power cut.** The key-file deletion is not forced to disk, so for a few seconds a power cut can leave it recoverable. Disclosed in `SECURITY.md`.
- **Our own desktop image, with a read-only root.** Today's desktop base image is a rolling tag, deprecated upstream, and can't boot read-only — so container scratch writes land on the host disk unencrypted (the traces gap in `SECURITY.md`). Our own image fixes the provenance, enables read-only root ("nothing *can* land outside encryption"), and carries the next item.
- **A tighter desktop sandbox.** Replace `apparmor=unconfined` with a custom profile that keeps confinement and allows only user namespaces (what desktop apps' own sandboxes need). Also the proper fix for Selkies rendering black on stock Ubuntu 24.04.
- **A real backup command.** Today the guide asks the user to run `tar` by hand and only *asks* them to Lock first — an unlocked copy can catch files half-written, silently. One command (or a panel button) should lock, copy, and check the result. Then cover backup → restore in the e2e suite.
- **Warn before the restore recipe deletes data.** The guide's restore steps run `rm -rf` on the data dir with no warning — run by mistake on a box that already holds files, they wipe it for good. Add a clear warning, and a guard that refuses to run where data already exists.
- **Verify the app-install guidance on a real box**, both streamers: install via `proot-apps`, relock, the app survives and its name never appears outside the encrypted folder.

## Next

### Security & privacy

- **Optional VPN exit for the desktop's traffic** — recommended before real use for at-risk users. Every site you visit sees your server's address (the browser runs there), which links you to the server. The plan:
  - You paste a WireGuard config from any VPN provider; a small exit container owns the desktop's network, so traffic can only leave through the tunnel.
  - **Fail closed:** VPN down = desktop offline, never a leak. Reaching the login/panel stays direct.
  - This is also the answer to "how do I install a VPN?" — VPN apps can't run *inside* the desktop (it has no tunnel device, on purpose).
- **Encrypt the remaining traces.** Route the desktop's log into the encrypted volume; encrypted swap where swap is needed; sweep leftover wiped-data directories on startup (and in the one-command removal, once it exists).
- **A stronger encryption tier for the whole disk** (LUKS under Docker), so even activity traces are encrypted at rest. Would also make plain `apt install` both persistent and encrypted (today it's temporary because the container's scratch layer is plaintext).
- **Password strength guidance at setup.** The access password is also the encryption key, but setup only enforces 8 characters. Add honest strength feedback (and maybe a higher floor) without making setup hostile.
- **Hidden-entrance follow-ups:** a generator that suggests memorable *real* words (today's makes pronounceable nonsense); view/change/disable the entrance from the panel (today it's fixed at setup); a way to reach the panel from inside the desktop (today you type `<entrance>/panel`).
- **Safer internal-secret handling** — e.g. the internal remote-desktop password that Docker stores in cleartext in its per-container config.
- **Small front-door hardenings.** A request-size cap at Caddy for the gate's pages; a cap on how many slow panel requests one session can hold open; a stricter lookup for the panel's notice messages.
- **A one-command removal that clears every named trace.** Today removal is a copy-paste recipe in the guide, and it leaves the built images, the watchdog config, and the two apt config files on the box — all carrying the product's name.

### Product

- **Flatpak app store** — the friendlier app-install path. Apps land in the encrypted home with a per-app sandbox, and the catalog is far bigger than proot-apps (including Signal and Discord). Costs image work in both desktops and a ~0.5–1 GB runtime download into the home (again after a wipe). Do it together with the own-image work — or sooner, if alpha users hit the proot-apps limits.
- **Live panel status.** Today the panel is a snapshot with a Refresh button. Make it update itself, and make the disk figure honest: show the desktop's real usage, not the whole host filesystem (which can also dip briefly right after a duress wipe — a small tell).
- **Auto-lock on idle.** After a long stretch of no real activity, Lock automatically — walking away then secures the box at rest. Needs real-activity detection (the desktop is one long-lived WebSocket, so idleness is invisible to the gate today).
- **Configurable resource limits + a disk quota.** Let setup (maybe the panel) set the desktop's memory cap, and add a disk quota — today a runaway desktop can fill the host disk.
- **Close the guide's known gaps** — each how-to verified on a real box first:
  - A help page for the panic cases: forgot password, forgot the entrance word, server unreachable, locked out by too many tries (the login limits appear nowhere in the guide today).
  - The file-transfer how-to and copy/paste — plus a first sentence in "using it" that drag-and-drop into the browser already works.
  - A Windows-friendly backup path, and a plain-words first-use intro for the tools the guide leans on (`scp`, AppImage, "tunnel", "A record").
  - The self-signed-certificate command, and example providers in hosting.
  - Honest expectations at install: how long the first build really takes on a small server, and the password rules (8 characters minimum; a passphrase of several words is best) said before the prompt asks.
  - Navigation and naming: a way back to the guide's start from every page, a "before you start" note with the monthly cost, a clickable link for reporting bugs, and one name for the streamer used everywhere.
- **Contributor docs** — a short `CONTRIBUTING.md` + issue/PR templates. Until then: bugs → GitHub Issues, security → private reporting (`SECURITY.md`).

### Reliability

- **Root-cause the first-connection glitch (Guacamole).** Occasionally the first connection to a fresh desktop shows "waiting…" for a few seconds before painting; it self-heals, but it's the first thing a new user sees. Prime suspect: the desktop healthcheck probes the RDP port every 2 s in a way xrdp logs as errors — flooding the log that would explain the race, and possibly feeding it. Fix the healthcheck to test real readiness at a calmer pace, guarantee a client-side auto-retry, then chase what remains.
- **The installer must not claim success it never checked.** It prints the URL as soon as its services start, but Caddy fetches the HTTPS certificate later — so with port 80 closed there is no certificate and the install still says it worked. Check the ports before the passwords are asked, the way the host self-test does, and make a real certificate part of "finished".
- **Fix the systemd watchdog check.** Bootstrap writes its drop-in only if `/etc/systemd/system.conf.d` already exists — on a stock Ubuntu it doesn't, so the watchdog is silently skipped on a host that runs systemd fine. Test `/run/systemd/system`, create the directory, reload.
- **Service health watchdog.** Ops watches the desktop's health and recovers it automatically (Restart desktop, then Restart everything) if it stays broken; today recovery is a human pressing the button. Complements the existing systemd hardware watchdog (which only catches a fully hung host).
- **Change the password-change order.** Compute the new login hash before re-wrapping the disk key, so the crash window that can lock you out shrinks to a single file write.
- **Report a key/volume mismatch distinctly.** Today every unlock failure becomes a generic error; ops can tell "this password doesn't match the existing disk" apart and should say so, pointing at the fix.
- **Settle what an ops restart does to a live session.** The gocryptfs daemon dies with the ops container; if its dead mount still reads as mounted, ops' startup reconcile could keep "running" over a dead home instead of coming up locked. Test on a real host; the safe fix may be to always tear down on ops start.
- **Sharpen the setup password-change guard.** Setup refuses a re-run that would change the access password. Two refinements: don't over-refuse a box that was set up but never logged in; give a malformed credentials file the same friendly message as a mismatch.
- **A re-run keeps the chosen streamer.** Setup reads the streamer only from the command (`STREAMER=…`), so re-running the installer without it silently moves a Selkies box back to Guacamole (files are kept; the guide now warns). Default to the box's current setting instead.
- **A failed update must not take the box down.** A re-run stops the running stack *before* it builds. So any failed build (a registry hiccup, a broken package) leaves the box down until the next re-run. The data is safe. Stop the old stack only right before starting the new one.
- **Cut a leaked session's live stream on re-login.** A new login evicts the old session, but an already-open stream isn't re-checked per frame. Verify whether the streamer drops the old connection when the owner reconnects; if not, make ops/gate do it. Until then, **Lock** is the real "cut everyone off".
- **Preserve a short tail of the desktop's logs** (RAM-only, capped, scrubbed) across teardowns, so the next mystery is debuggable after the fact — today those logs die with the container.
- **Verify the localStorage healer's token-clearing is still needed** now that header-auth re-authenticates every request; if not, shrink the one product script further.

### Dependencies & updates

- **Automated update watching.** Watch our pinned versions (base images, apt, npm, GitHub Actions) for security releases; open a tracked bump; rebuild and test; a human approves. First cheap step: GitHub-native Dependabot for the Actions pins. Then move the critical image pins from exact tags to immutable digests, managed by that tooling.
- **Pin the Docker installer.** `bootstrap.sh` fetches get.docker.com and runs it — the standard path, but unpinned. Fetch a known release with a checksum instead, like everything else we pin.
- **Catch a frozen desktop base.** The desktop bases are rolling tags on Docker Hub. If LinuxServer stopped publishing there, builds would keep working, but the base would stop getting security patches — and nothing would tell us. A CI check should fail when a base image is more than a few weeks old.

## Research first — decide after we learn more

- **The access/duress difference while already unlocked.** An access re-login reconnects to the running desktop (open apps survive); duress tears down and rebuilds — visibly slower in that one case. Decide whether the trade is acceptable or the two paths should match. (From a locked box both are identical.)
- **2FA.** Not obviously right for this product: the password is also the encryption key (2FA adds nothing against disk theft), and a second factor must not break the duress flow or its deniability. Design first, then decide.
- **WireGuard-only "paranoid mode".** No public web port at all — connect over WireGuard first, then open the browser. The strongest hiding, but it breaks "any browser, no app, no trace on the computer you're using" — the core promise for the coercion scenario. Opt-in at most; decide after the VPN-exit work lands.
- **LXCFS or similar**, so apps inside the desktop see the real memory/CPU caps instead of the host's totals (today they can be killed at the cap while believing memory is free).
- **KasmVNC** as a third streamer; **a streamer written in Rust** vs Selkies; **Android flavor** (redroid); **GPU encoding**; **phone/touch support**; stable/named URLs and subdomains.

## Testing & CI

The e2e suite runs on every PR (local, both streamers) and weekly against a real throwaway VPS — see [`docs/dev/e2e.md`](docs/dev/e2e.md). Improvements:

- **Harden the throwaway-VPS script:** vendor the OCR language file (a cold-runner flake), retry the security-group delete, per-run SSH keypair, SSH open only to the runner's IP, a pinned server image, a cloud key that can only delete our own test servers.
- **A merge queue**, so e2e runs once per merge candidate instead of per push.
- **Merge rules for a second maintainer.** Today only the maintainer has write access, so every merge is the maintainer's review (`docs/dev/repo-setup.md` §2). Before anyone else gets write access:
  - Add a `CODEOWNERS` file that names the maintainer.
  - Add a second ruleset: a code owner must approve. Make the Admin role *exempt* from it, so the maintainer's own PRs still merge on green checks.
  - Check first that "exempt" works on GitHub's Free plan.
- **Per-streamer e2e parallelism, only with a shared build cache** — tried without one: separate runners repeat the whole setup and rebuild the shared images for no wall-clock win.
- **Cover more journeys:** the decoy entrance on a real VPS; backup → restore; the app-install path; milder data-loss guards (streamer swap keeps data, entrance change keeps data).
- **Root-cause the flaky canary check.** The duress/reconfigure setup step occasionally never sees the planted desktop icon on an otherwise healthy box. Rare and not understood yet. On a failure, the report shows whether the file was written (the Desktop folder listing) and whether its icon showed (the screenshot).
- **Show what the OCR read when a text check fails.** Today a miss only says `never saw "File System"`, so you can't tell a label that is missing from one that was misread without re-running the OCR by hand. On a miss, attach the text the OCR read (and where it found each word) to the report. This is also what the canary check above needs.
- **Stop the "is the screen blank" check from crashing on a page reload.** It measures the pixels by running code inside the desktop page; if the page reloads during the check, it fails with `Execution context was destroyed` instead of trying again. It has failed the reboot test on Selkies this way. Do the pixel math in the test itself, outside the page. Why the page reloaded is not known yet.
- **Two missing test guards:** a unit test that pins the desktop container's security settings (memory cap, no swap, RAM-only scratch, no auto-restart), and session tests updated to pass the login id `issue()` now requires.
- **Fix the empty unit-test report panel** (the reporter can't parse Node's JUnit shape; wrap it or drop the panel).

## Later / maybe

- **An assistant guide + helper skills** — teach the architecture and its invariants well enough that an AI assistant (or new contributor) can make safe changes; plus user-facing skills: customize, deploy, troubleshoot.
- Bring-your-apps import, theming, more desktop flavors.
