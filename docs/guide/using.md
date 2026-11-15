# 5. Using it

## Open your desktop

Open the web address in a **desktop browser** and type your **access password**. After a few seconds your Linux desktop appears, right in the browser. It comes with a browser, a file manager, and a terminal to start.

Everything you save lives in your **home folder**, which is the encrypted volume. Close the tab any time; your session keeps running on the server.

One login at a time: signing in from a second computer or browser signs out the first.

## Install more apps

The rule of thumb: an app must land in your **home folder** — then it is encrypted and it survives restarts, upgrades, even a change of the underlying streamer. Two ways work today (a friendlier app store is on the roadmap):

**1. Portable apps with `proot-apps`** — a tool that is already in the desktop. Open the terminal:

```sh
proot-apps install libreoffice    # also: gimp, vlc, chromium, keepassxc…
proot-apps remove libreoffice
proot-apps update all
```

The full catalog (~165 apps) is at [github.com/linuxserver/proot-apps](https://github.com/linuxserver/proot-apps). Apps install into `~/proot-apps` (inside your encrypted home) and show up in the start menu.

> ⚠️ **Alpha honesty:** we haven't verified every app ourselves yet. These apps run a little slower than native ones, and they are **not** walled off from your files — same as any normal desktop app. Signal is missing from the catalog right now.

**2. Any portable Linux app.** Many apps (Firefox, VS Code, Telegram…) offer a "portable" download (a `.tar.gz`/`.zip` you just unpack) on their own site. Download it inside the desktop, unpack it in your home folder, run it. AppImage files work too — start them like this: `./SomeApp.AppImage --appimage-extract-and-run`.

**`apt install` is temporary — on purpose.** It works in the terminal, but the app disappears at the next lock, and until then the *name* of what you installed sits unencrypted on the server. Fine for a one-off tool; don't rely on it.

**VPN apps don't work inside the desktop.** The desktop can't create VPN tunnels — by design it has no tunnel device. A proper VPN option is on the roadmap. (Tor Browser *does* work: `proot-apps install torbrowser` — it needs no tunnel.)

For technical users: `pip`, `npm`, `cargo`, micromamba/conda — all of these install into your home by default, so they're encrypted and persistent too.

## The control panel

Go to your entrance address with **`/panel`** on the end. If you set a secret entrance word at setup (the default), that's `https://…sslip.io/<your-word>/panel`; if you turned the decoy off, it's just `https://…sslip.io/panel`. From here you can manage the desktop **without SSH**, even if the desktop itself is stuck:

- **Lock** — close the desktop and lock your files. Needs your password to open again — same as after a server reboot. Use it when you're done or walking away.
- **Lock immediately** — the emergency version: locks instantly, without waiting for apps to close cleanly.
- **Sign out** — end your sign-in but keep the desktop and apps running. Log back in to pick up where you left off.
- **Restart desktop** — a gentle restart if the desktop is misbehaving; your files are kept, open apps close.
- **Restart everything** — for a stuck or blank screen; restarts the desktop and the streaming service (your files are safe; you sign in again).
- **Change password** — change your access or duress password.

The panel also shows the desktop state, disk space, and uptime — and reminds you when the software is due an update.

If a red message won't clear, or the panel says "not responding": **[troubleshooting](troubleshooting.md)** shows what actually went wrong.

## Back up your data

See **[backups](backup.md)** — make one, download it, and put it on a new server.

## The duress password — what it really does

If someone forces you to log in, type your **duress** password instead of the access one:

- Your real data is **destroyed instantly and permanently**.
- A **normal-looking empty desktop** opens, as if the machine was always empty.
- From then on, that duress password behaves like a fresh access password (it keeps opening the same empty desktop). Your old access password stops working.
- **Afterwards you have no duress password.** The one you used is now your only password. When you're somewhere safe, set a new one from the panel if you want the protection again. Nothing will remind you — ElseDesk never shows whether a duress password is set, because that itself would be a clue.

There is **no "are you sure?"** — it's meant to be used under pressure. Use it only when you mean it. Read the honest limits in **[safe use](safety.md)** before you rely on it.
