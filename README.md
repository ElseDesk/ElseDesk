# ElseDesk

Your own Linux desktop on a rented server, opened in any browser. Your files and apps live on the server, encrypted with your password — not on the computer you're sitting at.

If you're ever forced to log in, you have a second password — the **duress password**. It instantly destroys your data and opens an innocent, empty desktop instead.

> ## ⚠️ Alpha — not for real use yet
>
> ElseDesk has not had an independent security audit — arranging one is our next step. Until it's done, don't put real data, accounts, or secrets behind it.
>
> Today it's a working demo to learn from and to test. Please break it and tell us what you find. What we're working on next is in the [roadmap](ROADMAP.md).

## What you get

- A normal Linux desktop (Ubuntu + XFCE) — a browser, a file manager, a terminal, and any apps you add — running on your server, shown live in your browser tab. Use it like a machine of your own: install programs, keep files, sign in to sites; everything you put on it stays there, encrypted.
- A password screen in front of it. It is part of ElseDesk and runs on your own server — there is no company in the middle, no account, no cloud service.
- **Encryption at rest**: the server's disk holds only scrambled data. The key comes from your password when you type it and is never stored on the server — so a stolen, copied, or rebooted server stays locked.
- The **duress password**: type it instead of your normal one, and your data is destroyed on the spot while an ordinary empty desktop opens. The person forcing you sees a machine that was always empty.
- A **hidden entrance** (on by default): to anyone who doesn't know your secret path, your server looks like one blank web page.
- **One-command install** on a cheap rented server, written so a non-technical person can do it with the guide.

## The honest limit

ElseDesk protects you from someone **pressuring you in the moment**. It does **not** hide from a forensic lab that seizes the server and studies the disk — wiped data leaves traces a lab can notice. Please read the [safe use guide](docs/guide/safety.md) before you rely on anything — it says plainly, in everyday words, what is protected and what is not. (The precise version for technical readers: [`SECURITY.md`](SECURITY.md).)

## Get started

**Not technical?** Follow the **[step-by-step guide](docs/guide/README.md)** — it takes you from "which server do I buy" to a working desktop, assuming nothing.

**Know your way around a server?** The short version: rent a small Ubuntu 26.04 VPS (KVM, 2 GB RAM or more), SSH in, and run:

```sh
curl -fsSL "https://github.com/ElseDesk/ElseDesk/releases/latest/download/elsedesk-install.sh" -o elsedesk-install.sh && sudo sh elsedesk-install.sh
```

(The command saves the installer to a file and then runs it.)

It installs everything, asks its questions as it goes, and prints your personal web address. Open that address and type your access password — your desktop is there.

ElseDesk ships two streaming engines: **Guacamole** (the default) and **Selkies** (experimental, there to compare). You don't have to choose — the default just works. Switching is one setting; see the [install guide](docs/guide/install.md).

## For developers and reviewers

Start with the **[developer guide](docs/dev/README.md)**: the code map, how to run it locally, and the tests. The design lives in two documents: **[what ElseDesk promises](docs/requirements.md)** and **[how it's built, and why](docs/architecture.md)**.

Everything builds from readable source on your own server with plain `docker compose` — you never run a prebuilt binary of ours.

## License

[AGPL-3.0](LICENSE). Use it, study it, change it freely. If you run a modified version as a network service for others, you must offer them your version's source.
