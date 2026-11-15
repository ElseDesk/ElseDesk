# ElseDesk — user guide

A private Linux desktop that lives on a small rented server and opens in your web browser, behind a password. What you keep on it is **encrypted**. A second **duress password** instantly wipes it and shows an empty desktop, so nobody can force your data out of you.

> ⚠️ **Alpha — not audited. Don't put real secrets on it yet.** See [safety](safety.md).

## Set it up in five steps

1. **[Choose and buy a server](hosting.md)** — what kind, how big, where.
2. **[Connect to it](connect.md)** — over SSH, even if you've never done it.
3. **[Install](install.md)** — one command; it asks you for two passwords and a secret entrance.
4. **[Your web address](domain.md)** *(optional reading)* — the install gives you a working address; this page is for using your own domain instead.
5. **[Use it](using.md)** — open the desktop, install apps, back up, the control panel.

Then read **[safe use](safety.md)** — the tips and the honest limits — **[backups](backup.md)**, and **[keeping it updated](updates.md)** (nothing updates or reboots without you). When you no longer need the server: **[remove ElseDesk](remove.md)**.

## Stuck?

**[Troubleshooting](troubleshooting.md)** — closed ports (the usual cause), and how to read the server's logs.

Found a bug? Open a GitHub Issue. Found a security hole? Don't post it publicly — use the private route in [`SECURITY.md`](../../SECURITY.md).

## What it's good for

- A **clean, separate workspace** you can reach from any computer's browser — your files stay on the server, not on the computer you're sitting at. ([Safe use](safety.md) covers the small traces any browser keeps.)
- **Encrypted at rest**: if the server is seized or the disk is copied, it's unreadable without your password.
- A **duress password** for the moment someone forces you to log in: it destroys the data and shows an ordinary empty desktop.

## What it is *not* (be honest with yourself)

- Not a defence against a forensic lab that closely studies the disk — it defends against someone **pressuring you in the moment**. See [safe use](safety.md) and [`SECURITY.md`](../../SECURITY.md).
- Not audited yet. Treat it as a demo you can learn from, not a vault for real secrets.
