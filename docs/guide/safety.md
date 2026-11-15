# Safe use — tips and honest limits

Please read this before you rely on ElseDesk for anything that matters. The full, technical version is in [`../../SECURITY.md`](../../SECURITY.md); this is the plain one.

## The most important limit

ElseDesk protects you against **someone pressuring you in the moment** — a person standing over you who makes you log in sees an ordinary, empty desktop.

It does **not** protect you against a **forensic lab** that seizes the server and studies the disk closely. The wiped data still leaves traces (random bytes where "something big" was), and there are signs on disk that a second (duress) password exists. We can't honestly hide those. So:

> Think of it as protection against **coercion**, not against **expert forensic analysis**. And it has **not been audited** — during alpha, treat it as a demo, not a vault.

## While it's unlocked, whoever controls the server can look in

Encryption protects a **locked** box. While you're signed in, the server holds the key in its memory — it has to, to show you your files. Two honest consequences:

- **The hosting company can read a live session.** Renting a server means trusting its owner: while the box runs unlocked, the company can copy the machine's memory — key included — without ever touching your login. A **locked** box gives them nothing: no key anywhere, only scrambled data. If the hosting company itself is part of what you're hiding from, only a machine you physically own answers that.
- **So can an intruder.** Anyone who breaks into the server while it's unlocked can read your open files — like on any computer someone is signed in to.

The habit that keeps this small: **Lock whenever you're done.** A locked box is a sealed box — to the provider, an intruder, or a thief alike.

## Tips for safe use

- **Pick two strong, very different passwords.** The access password is also your encryption key — if you forget it, the data is gone; there is no reset.
- **The duress password is a real weapon.** It destroys your data with no confirmation. Choose it so you'd never type it by accident, but could recall it under stress.
- **Keep off-site backups** of anything you can't lose — the duress wipe destroys the server, never your backups (that's on purpose, and it lets you recover after a genuine wipe). Remember the flip side: wiped data still exists wherever a backup of it is. Know where your backups are, and keep them somewhere you control.
- **Lock when you step away.** Use the panel's **Lock** — your session does not time out by itself. A locked (or rebooted) server reveals nothing without the password. (**Sign out** only ends your sign-in; the desktop keeps running until you Lock.)
- **Use a private/incognito window on any computer you don't fully trust.** Your files never touch the computer you browse from — but the browser remembers the address (including your secret entrance word) in its history, and one set to "continue where you left off" can even reopen your signed-in session. A private window leaves no history, and closing it ends the session.
- **If locking ever fails, power the server off.** The panel tells you in red when a lock did not work. Powering off — even pulling the plug — is safe and locks everything: your files are only readable while the server is on and unlocked.
- **Keep the server close and updated.** A nearby server feels better; a patched host is safer. Re-run the installer to upgrade.
- **Turn off swap** if your provider left it on (the installer warns you) — it can let decrypted data touch the disk under memory pressure.

## Your server's address is public — plan for it

- Internet scanners index every server, so "something is at this address" is public from day one. The **secret entrance** (on by default) hides *what* runs here — a scanner sees a blank, empty-looking server, not ElseDesk — which is a real, if light, benefit. But it is not a hiding place: the address itself is still public (it's in the public certificate logs), and the entrance word is only as secret as the URL you keep. So your real protection stays the **password and the encryption** — never the secrecy of the address or the word.
- **Every website you visit from the desktop sees your server's address** (the browser runs on the server). Sites you sign in to can tie that address to your name.
- For browsing you'd rather not have tied to your server: download **Tor Browser** (torproject.org) *inside* the desktop and do that browsing there — it runs from your home folder, which is encrypted. A VPN browser extension also works. A built-in VPN option is on the roadmap.
- Someone who dislikes you can rent a junk-traffic flood (**DDoS**) against your address. Your data stays encrypted and safe — the server is just unreachable for a while. Careful: unreachable also means **you can't press Lock**, and a flood doesn't lock the box by itself. If that worries you, power the server off from your provider's control panel — that always works, and a powered-off box is locked. Two preparations help: a provider with **included DDoS protection** (see [hosting](hosting.md)), and a **backup**, so you can move to a fresh server with a new address in minutes.

## What leaves a trace (alpha)

- The desktop's own logs and its temporary writable layer aren't encrypted yet. They're removed when the desktop is recreated or on duress — but "removed" means deleted, not overwritten: a forensic lab could still dig the bytes out of free disk space.
- Two password hashes on disk reveal that a second password exists.

These are known alpha gaps, listed honestly in [`../../SECURITY.md`](../../SECURITY.md). When in doubt, don't put anything on ElseDesk you couldn't afford to have discovered.
