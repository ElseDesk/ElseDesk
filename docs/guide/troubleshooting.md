# If something goes wrong

## Closed ports — the most common problem

On the big clouds a new server starts **closed to the internet**. That is a normal default. What gets let in is a list of rules the provider calls a **security group** (or "firewall", or "network rules"). In your provider's panel, find it and allow **incoming** traffic on three ports:

| Port | What it's for | If it's closed |
|---|---|---|
| **22** | SSH, to set up | `ssh` hangs, then times out |
| **80** | getting the free HTTPS certificate | the browser warns the connection is not secure |
| **443** | your desktop, in the browser | the web address never loads |

Leave "source" (or "from") at anywhere. Your password and your secret entrance are what protect the desktop, not a hidden port.

Simpler VPS hosts usually allow all three already. If you find nothing like this in your panel, there is nothing to fix.

> ⚠️ **The installer does not check this yet.** It prints your address and finishes as if all is well, because the certificate arrives a moment after it exits. So a closed port 80 looks like a good install. It's on the [roadmap](../../ROADMAP.md).

After you open port 80, run the installer again ([install](install.md)) — that is the simplest way to get the certificate. Let's Encrypt allows only about **5 failed tries per address per hour**, so if it still fails, wait an hour and try once more.

If the address doesn't load at all, check too that you typed it exactly as the installer printed it, **including your secret word**. Without the word you get a blank page, not an error — that is the decoy working.

## The desktop says "waiting…" at first

On the first connection to a fresh desktop, the screen can show "waiting…" for a few seconds before it paints. It fixes itself — give it a moment. If it stays stuck, press **Restart everything** in the panel.

## Reading the logs

The panel tells you *that* something failed. The server's logs tell you *why*. You need them when the panel shows a red message that won't clear, says "not responding", or when you ask us (or anyone) for help.

You'll need SSH — the same way you connected to install ([how to connect](connect.md)). Then:

```sh
cd /opt/elsedesk                # where the installer put everything
sudo docker compose ps           # is every service running?
sudo docker compose logs --tail 100 ops     # the privileged half: unlock, lock, desktop
sudo docker compose logs --tail 100 gate    # the web half: login page, panel, sessions
sudo docker compose logs --tail 100 caddy   # the front door: TLS, certificates
```

(The `sudo` matters on clouds where you log in as `ubuntu`, not `root` — without it Docker refuses with "permission denied".)

What to expect in there:

- **Every failed command is one line in the `ops` log** — for example `ops: lock failed: could not unmount the volume`. That line is the answer to "what actually went wrong".
- **Logs never contain passwords** or anything you typed or did on the desktop. They are safe to copy into a bug report.
- **Logs are small by design** (capped at ~3 MB per service), so there is no history to dig through — what you see is recent.

Two blunt fixes, in order:

1. `sudo docker compose restart ops` — the control service restarts and comes back **locked** (that is the design, not a failure). Your data is intact; sign in again.
2. **Power the server off.** If nothing responds at all, this is always safe: a powered-off box is locked, because your files are only readable while the server is on and unlocked.
