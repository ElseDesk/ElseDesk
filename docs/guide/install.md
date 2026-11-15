# 3. Install

You're connected to your server (from step 2). Installing is **one command**, then a few quick questions — your **web address**, **two passwords**, and your **secret entrance**.

## The command

On your server (the terminal you opened in step 2), run:

```sh
curl -fsSL "https://github.com/ElseDesk/ElseDesk/releases/latest/download/elsedesk-install.sh" -o elsedesk-install.sh && sudo sh elsedesk-install.sh
```

This one line does two things: it saves the installer to a file, then runs it. (It's deliberately not the usual "pipe it straight into the shell" one-liner — the installer needs your keyboard, to ask for your passwords.)

**Want to try the other desktop engine (Selkies)?** Add `STREAMER=selkies` before `sh`:

```sh
curl -fsSL "https://github.com/ElseDesk/ElseDesk/releases/latest/download/elsedesk-install.sh" -o elsedesk-install.sh && sudo STREAMER=selkies sh elsedesk-install.sh
```

Both work; **Guacamole is the default**. You can switch later by re-running the installer with (or without) that setting — your desktop and files are kept.

> ⚠️ **Selkies shows a black screen on Ubuntu 24.04** — a security policy on that Ubuntu version blocks a sandbox feature Selkies needs (details in [`SECURITY.md`](../../SECURITY.md)). It works on 26.04 (where our weekly Selkies test runs — the installer prints a "less-tested" note there; that's expected) and on 22.04. The default engine, Guacamole, works everywhere. Advanced users can allow it on 24.04 with `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` — but that removes one layer of the host's own hardening and resets at reboot, so we don't recommend it.

## What to expect while it runs

The installer first checks your server can run the encrypted volume (see [hosting](hosting.md) — this is what rules out the cheap "container" VPS), installs Docker, and builds everything **from readable source** on your own server — no pre-built binaries to trust. The first build takes a few minutes. Along the way it asks you three things:

1. Your server's **public IP** (or your own domain), to build your free HTTPS address. It shows the IP it detected as a hint, but you type it yourself — on some clouds (AWS/GCP/Azure) the detected one is a private address that wouldn't work from a browser. See [web address & domain](domain.md).
2. Your **two passwords** (next section).
3. Your **secret entrance word** (section after next).

At the end it prints the **full web address** to open — your server plus your secret word.

If anything fails midway — or your connection drops — just run the same command again: a re-run is safe, it keeps your data and settings.

## The two passwords

You'll be asked for each one twice, and the typing is hidden.

- **Access password** — unlocks your desktop. Use a strong one; it's also the key that encrypts your files, so if you forget it, the data is gone for good.
- **Duress password** — your emergency, **optional but recommended** (press Enter to skip; you can add one later from the panel). If you're ever forced to log in, type this one instead: it **destroys your data** and opens a normal-looking empty desktop. It must be different from the access password. More in [using it](using.md) and [safety](safety.md).

## The secret entrance

Last, setup offers a **secret entrance** — a hidden path your login sits behind (the "decoy"). It is **on by default**: it shows a suggested word, and you press **Enter** to take it. To anyone who doesn't know the word — a random scanner, a stranger who has your IP — the server looks empty: every other address just returns a blank page. Your web address becomes `https://…/<your-word>`.

- Press **Enter** for the suggestion, `r` for another, `1` for a single short word (weaker — fine against scanners, guessable by someone probing your server), `own` to type your own, or `off` to skip it (skip only if you reach the box over a tunnel or VPN).
- **Remember it.** It isn't written down for you anywhere, and with the decoy on it's the *only* way in. If you lose it, re-run the installer on the server — it shows your current word.

What this does and doesn't protect: [safe use](safety.md) and [`SECURITY.md`](../../SECURITY.md).

## After it finishes

It prints a web address — your server plus your secret entrance word (or just the server's address, if you turned the entrance off). Open it in a desktop browser and enter your **access** password — you're in.

The printed address works as-is; there is nothing more to set up. If you'd rather reach your desktop at your **own domain**, you can add one at any time — see **[web address & domain](domain.md)**. Otherwise go straight to **[using it](using.md)**.

## Upgrading later

Nothing updates itself — you decide when. See **[keeping it updated](updates.md)**: in short, save your work, download the installer again (the same command as above — that is what brings the newest ElseDesk), and run it with `FORCE_REBUILD=1`. The update ends your session and locks the box while it works; when it finishes, sign in again — you're on the new version. Your data is kept. (Chose Selkies? Add `STREAMER=selkies` again.)
