# Security — what ElseDesk protects, and what it does not

> **Alpha. Not audited. Do not put real data, accounts, or secrets behind it yet.** If anything in this document is unclear or wrong, that is a bug — please tell us.

This is the precise version, written for a technical reader. The same facts in everyday words, with practical tips, are in the user guide: [safe use](docs/guide/safety.md).

## In short

ElseDesk gives you a Linux desktop in your browser, behind a password, on a server you rent. Your files are encrypted on the server's disk, and the encryption key is derived from your password — the server never stores it. A second, **duress** password destroys the data the moment it is used and opens an innocent empty desktop.

This protects you from a person **forcing you to log in right now**, and from anyone who **seizes the server or copies the disk** and tries to read your files. It does **not** protect against a forensic laboratory hunting the disk for traces, and it has not been independently audited yet. Details below.

## What we protect

1. **Nobody can reach the desktop from the internet.** The desktop can browse *out*, but the only thing accepting connections from outside is Caddy (the front door) — and the only way through it is the gate's password check. Everything else sits on private Docker networks.
2. **A stolen disk is unreadable.** The data volume is `gocryptfs` ciphertext. The key is derived from the password you *type* — it is not stored anywhere on the box. A powered-off, rebooted, or seized machine sits locked until someone enters the password.
3. **A forced login reveals nothing.** Typing the duress password destroys the key (instant, irreversible) and opens a normal-looking empty desktop — nothing on the screen, in the panel, or in the logs shows that a wipe happened.
4. **Brute force is slowed.** Login is rate-limited per IP, and passwords are stored only as slow, memory-hard hashes (scrypt) — never in plaintext.

## What we do NOT protect against

### A forensic lab studying the disk

This is the most important limit. A coercer looking at the screen sees an empty desktop. An expert who **images the disk** — makes a bit-for-bit copy, the standard first step of computer forensics — sees more:

- **They see ElseDesk itself.** The containers, paths, and files are all over the disk, and this source code is public — so a lab knows immediately that a duress feature *exists*. The real question a lab asks is "**was it used?**".
- On that question the design holds where it can: the password file's shape never changes (always exactly two hashes — after a wipe the duress hash becomes the access hash and a dead random one refills the slot), and file timestamps only show *when* the passwords last changed — a wipe looks exactly like an ordinary password change.
- But destroyed data still **occupies free space as random bytes**, and `gocryptfs` does not pretend encrypted data isn't there (it is not a "hidden volume" system). A large volume's worth of leftover randomness next to a young, nearly-empty volume can tell the story anyway.

So: strong against a person pressuring you right now. Not a defense against seizure followed by laboratory analysis.

### Your server's address is public — and every site you visit sees it

Your server has one fixed public address (its IP). Two facts to plan around:

**The address is not a secret.** Scanning services connect to every address on the internet around the clock and publish what answers, so "a web server lives here" is public knowledge within days of setup. The default no-domain address (sslip.io) also puts the IP into Certificate Transparency logs — the public list of every HTTPS certificate ever issued. Your protection is the password and the encryption, never the secrecy of the address.

**Websites see your server, not your laptop.** The browser runs on the server, so every site you open sees the server's address. Anyone who can make you load anything — a link, an image in a mail — learns it in one step. A motivated adversary can cheaply establish "this person ↔ this server".

What someone who knows the address can do:

- **Flood it offline (DDoS).** Junk-traffic floods can be rented for a few dollars by anyone, no skill needed. The usual outcome: your provider blocks all traffic to your address for hours or days. Nothing is breached — a flood doesn't touch the data. But know two things: you cannot reach the desktop, the panel, or the duress login while it lasts; and a flood does **not** lock the box — if you were unlocked when it started, you stay unlocked and can't press Lock. The sure move is powering the server off from your provider's control panel (that path isn't flooded, and a powered-off box is locked). What helps beforehand: a provider with built-in DDoS filtering, and a backup so you can move to a fresh server in minutes.
- **Guess passwords, slowly.** Login is rate-limited per IP and the hash is deliberately slow — but a botnet has thousands of IPs. Your real wall is the password itself: make it long, ideally a passphrase of several random words.
- **Try to recognize ElseDesk.** This code is public, so the login page's exact bytes are a searchable signature. The **hidden entrance** (on by default) prevents that: your login lives under a secret word, and every other path — including `/` — returns one blank page, so a scanner cannot tell ElseDesk is here. Keep the generated word (strong), or pick a long one of your own — a short word can be guessed by someone probing your specific server. It hides *what runs here*, not *that a server exists*: the TLS certificate is still public. Full design and limits: [`docs/design/decoy-front.md`](docs/design/decoy-front.md).
- **Join your browsing into one profile.** One address = one user, always the same. Ad networks and data brokers can connect everything done from the box, and a single sign-in to a real account puts your name on that profile. For browsing you don't want tied to the server, install Tor Browser *inside* the desktop (it runs from the encrypted home). An optional VPN exit is on the roadmap.

### Backups survive the wipe — on purpose

The backup recipe copies the encrypted data together with its wrapped key file. The copy is useless without your password, so it is safe to store anywhere — and it is a full, independent copy of your data. **The duress wipe destroys the server, never your backups.** If a backup exists somewhere, the data still exists there. Know where your backups are.

### A live, unlocked server is an open book to root

If someone gets root (or control of Docker) on the server **while it is running and unlocked**, it is over — they can read the decrypted files, like on any computer you are logged into. Encryption at rest protects a locked, seized, or powered-off box; it cannot protect a live session from its own administrator.

### Your hosting provider can always reach a live server

Renting a server means trusting whoever owns it. While the box runs unlocked, the provider *is* that root-equivalent administrator: on a VPS they can snapshot the machine's memory — which holds the decryption key during a session — without ever touching your login. Even rented *dedicated* hardware doesn't fully close this (physical attacks on RAM exist). A **locked** box gives them nothing new — no key in memory, only ciphertext on disk — so the exposure is the live, unlocked session. If your threat model includes the hosting provider itself, only hardware you physically control answers that.

### No audit yet

No third party has reviewed this code — arranging an independent audit is our next step. (An automated internal security review found no high-confidence exploitable bug; that is not a substitute.) Until the audit happens, treat ElseDesk as a demo.

## How it is built to keep those promises

For the technical reader; the complete design is [`docs/architecture.md`](docs/architecture.md).

```mermaid
flowchart LR
    B([your browser]) -- HTTPS --> C["Caddy (front door)"]
    C -- "auth check, every request" --> G["gate — ours, powerless"]
    C -- "valid session only" --> S["streamer — off-the-shelf"]
    G -. "command files" .-> M[("mailbox (RAM-only)")]
    M -. "read, one at a time" .-> O["ops — ours, privileged"]
    O -- "mount / wipe / desktop" --> V[("encrypted volume")]
    S --- D["desktop"] -- "home folder" --> V
```

**Our code** — small, TypeScript, built from source on your box:

- **Gate** — web-facing and **powerless**. It checks the password, holds the session, and serves the panel. Its only way to make anything happen is dropping a command file into the mailbox. It has no Docker access and cannot mount, unmount, or wipe anything. (It does hold a read-only copy of the password hashes to reject wrong logins fast — why that is an accepted trade-off: [`docs/architecture.md`](docs/architecture.md) §4.)
- **Ops** — **privileged** (the Docker socket + the crypto) with **no network listener at all**. Nothing can reach it over any network. It reads the mailbox, decides everything itself, and acts. It re-checks every password against its **own** copy of the hashes — it never trusts the gate's word — so even a fully compromised gate cannot trigger a wipe without the real duress password.
- **The mailbox** between them — a RAM-only folder (tmpfs). Commands go in, status comes out. That is the entire interface between the web side and the privileged side.

**Off-the-shelf** — big, widely used projects we did not write, pulled at pinned versions:

- **Caddy** — TLS and one auth check; the only process exposed to the internet.
- **The streamer** (Guacamole by default; Selkies as an experiment) — turns the desktop into pixels in your tab. It sees your whole session — screen and keystrokes — so what this component is matters even behind our gate. The two Guacamole containers that carry the session (its web app and its protocol relay, guacd) are therefore kept on **internal-only Docker networks with no route to the internet**: even a backdoored build of them would have nowhere to send your session (checkable with `docker network inspect`). The only container with outbound internet is the desktop itself. Selkies streams from *inside* the desktop container, which must have internet — it can't get this protection, one reason Guacamole is the default.
- **gocryptfs** — the encrypted filesystem; **Ubuntu + XFCE** — the desktop image.

The rule that shapes all of it: **the code that faces the internet has no power, and the code with power does not face the internet.** One merged app would be simpler — but a single bug in it would be root on the host, and root can fake a duress wipe or quietly log your password, breaking the promises retroactively. With the split, our most likely bug (a web bug in the gate) is bounded: no password → no key → no data. You can check the gate's powerlessness yourself: `docker inspect` shows it has no Docker socket, no `/dev/fuse`, no capabilities.

## Known gaps and trade-offs (alpha)

What each one is, why it is accepted for now, and the plan.

- **Traces outside the encrypted home.** Whatever the desktop's OS writes outside your home folder — service logs, records of `apt` installs, the internal remote-desktop account — lands on the host disk **unencrypted** until Lock or a wipe removes the desktop container.
  - Removal deletes but does not overwrite: the bytes linger in free disk space until reused, recoverable only by raw-disk forensics (the attacker we already do not stop).
  - Your own files are measured to stay inside the encrypted home — method and results: [`docs/design/disk-at-rest.md`](docs/design/disk-at-rest.md).
  - Plan: a read-only desktop, so nothing *can* land outside encryption (needs image work; before real use).
- **The desktop container runs with reduced sandboxing.** Two standard Docker protections are off for the desktop (`seccomp=unconfined`, `apparmor=unconfined`), because modern desktop apps sandbox *themselves* (GTK's image loader, Flatpak) and need user namespaces the default profiles block.
  - What it costs: one defense-in-depth layer, on the desktop only. It matters only if you run malware inside your own desktop *and* it hits an unpatched kernel bug.
  - What still holds: the desktop stays confined by namespaces, dropped capabilities, a memory cap, and a network that cannot reach the gate. The core promises (encryption, duress) live in ops, which — like the gate and Caddy — keeps its default profiles.
  - Plan: a custom profile that re-enables confinement but allows user namespaces, together with the own-image work.
  - Related quirk: stock Ubuntu 24.04 blocks user namespaces at the *host* level even for unconfined containers, so the experimental **Selkies** desktop renders black there. It works on 26.04, the one version we test. The default Guacamole desktop is unaffected.
- **The change-password form is not rate-limited yet.** Login is. The form needs a valid session to reach, but a stolen session cookie would allow unthrottled guessing of the access password there. Scheduled to be fixed before real use.
- **Password guessing from many addresses can make login unavailable.** The limit on guesses is per address, and checking a password is deliberately expensive — enough addresses at once keep the checker fully busy, so nobody can log in (the duress password included) while it lasts. Nothing is breached, and it ends when the guessing stops. Scheduled to be fixed before real use.
- **Sign-out works without a session.** The sign-out request doesn't check for one, so anyone who knows your entrance can end your session over and over — you can't stay signed in while they keep at it. Nothing is unlocked, read, or changed on disk. Scheduled to be fixed before real use.
- **The panel lets you set the two passwords equal — which silently disables duress.** Setup refuses a duress password equal to the access one; the panel's Change password does not yet. If you set them equal, typing the "duress" password just unlocks the real desktop. Until the fix: keep them different. Scheduled to be fixed before real use.
- **The gate sees your password at login.** Checking a password means holding it in memory; the gate then passes it to ops as a file in the RAM-only mailbox (mode 0600, deleted the moment ops picks it up). It is never written to disk. Host swap staying off is what keeps "RAM-only" true — setup warns about that.
- **Host swap can leak.** If the host has swap on, anything in RAM — including decrypted data — can spill to disk under memory pressure. Setup warns and prints the command to turn swap off; we cap the desktop's memory so the host shouldn't need it.
- **One helper is briefly root on the host at startup.** Making the unlocked volume visible to the desktop requires marking one folder as a "shared mount" — a host-level operation. A one-shot helper container does exactly that line of work with host privileges and exits. If you prefer, run that one command on the host yourself and remove the helper (see the architecture doc).
- **Ops holds the Docker socket — root-equivalent power.** Controlling Docker means controlling the machine; ops needs it to create and destroy the desktop. That power has to live somewhere, so all of it is in ops, and ops has no network of any kind. If ops itself were compromised it would be game over — which is why ops stays small and readable, and why the audit matters.
- **An internal password sits in Docker's config.** The streamer logs into the desktop with a generated internal password; Docker stores it in cleartext in its own per-container config file on the host (it also sits in the stack's `.env` file, owner-only). It is never reachable from the internet and unlocks nothing beyond what the desktop already has — but it is a real secret on disk, so we say so.
- **Logs.** The gate/ops/caddy logs are size-capped and never contain passwords or anything from your session — a failed action logs one generic line. The desktop's own log (capped, 512 KB) lands unencrypted on the host and can show that a desktop ran and when. Plan: route it into the encrypted volume.
- **A duress login needs the control service up.** The wipe is a queued command to the privileged service (ops); if ops is down or restarting at that exact moment, the command can be lost — no wipe, and the real desktop can come back. Rare (ops restarts by itself within seconds), but real. Scheduled to be fixed before real use.
- **A power cut right after a duress wipe can undo it.** The wipe deletes the key file, but a disk commits that change on its own schedule — typically within seconds; cutting power inside that window can leave the key file recoverable by forensics. Scheduled to be fixed before real use.
- **Duress timing is near-identical, not identical.** A duress login does one extra key-setup step — about a second more than a normal unlock. A first-ever unlock does the same step, so an observer with no baseline learns nothing. We disclose this rather than padding every login.
- **The panel's disk number can dip right after a wipe.** The old data is deleted in the background, so for a short while the free-space figure is lower than a truly empty box would show. It covers the whole host disk, so the dip is small — but a careful observer who knows what to expect could notice it.
- **A crash mid password-change can lock you out (data intact).** Changing the access password re-wraps the disk key, then updates the login hash. A crash in the instant between the two leaves them out of step: the login form stops accepting either password, but the volume is whole under the new password. Recovery needs server access. Rare; never a data loss, never a duress leak.
- **No disk quota on the desktop yet.** A runaway desktop can fill the host disk (with unencrypted scratch data). On the roadmap.
- **Single user.** One access password, one duress password, one person. No accounts, no roles.

## Reporting

**Ordinary bugs** (crashes, wrong behavior, confusing docs): please open a **GitHub Issue**.

**Security vulnerabilities:** please do **not** open a public issue. This is a tool people may lean on under real pressure, so a publicly posted exploit could put someone at risk before a fix exists. Instead email **elsedesk.diligence191@passmail.net**, or use **GitHub's private vulnerability reporting** on this repository — the **Security** tab → **Report a vulnerability**. Both reach the maintainers privately. We will confirm we received it, work on a fix, and credit you if you want.

Please assume this alpha has bugs — it has had no external audit — and tell us what you find. That is the fastest way to a version worth trusting.
