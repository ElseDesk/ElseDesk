# Keeping it up to date

**You are in control. ElseDesk never updates or reboots itself behind your back** — an update ends your session and locks the box while it works, so it would interrupt whatever you're doing. You decide when.

Two separate things need updating: **the server's own Ubuntu** (the machine under everything), and **ElseDesk itself** (the desktop and our code). They update separately, below.

The control panel helps you remember: once your desktop's software is about a month old, the panel shows a gentle "consider updating" note. It reads the build date locally — ElseDesk never phones home.

## The server's Ubuntu

Your data is **not** touched by this (it lives in the encrypted volume), so patching the server is always safe.

**By hand** — every few weeks, connect over SSH ([how](connect.md)) and run:

```sh
sudo apt update && sudo apt upgrade
```

If it says a reboot is needed, reboot whenever convenient — ElseDesk comes back **locked**, waiting for your password.

**Automatically** — if you'd rather not remember, turn on Ubuntu's own auto-patching. It installs security fixes quietly and **never reboots by itself**; a fix that needs a reboot just waits for you. Run these three lines once on the server:

```sh
sudo apt install -y unattended-upgrades
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' | sudo tee /etc/apt/apt.conf.d/20elsedesk-auto-upgrades
printf 'Unattended-Upgrade::Automatic-Reboot "false";\n' | sudo tee /etc/apt/apt.conf.d/51elsedesk-no-reboot
```

(Adding `ENABLE_AUTO_SECURITY_UPDATES=1` in front of an installer run does exactly the same — handy the next time you're updating ElseDesk anyway.)

**On an older Ubuntu, like 24.04?** You don't need to move. The default engine works there, and 24.04 gets security fixes until 2029. We test only 26.04, so an ElseDesk update prints a "less-tested" note on your server — that's expected. We haven't tested upgrading a running ElseDesk server to a new Ubuntu version in place (`do-release-upgrade`).

## ElseDesk itself

Three steps, on the server:

**1. Finish what you're doing.** The moment the update starts, it ends your session and locks the box — so save any open work in the desktop first.

**2. Download the installer again.** A fresh download is what carries the newest ElseDesk — re-running an old copy would rebuild the old version:

```sh
curl -fsSL "https://github.com/ElseDesk/ElseDesk/releases/latest/download/elsedesk-install.sh" -o elsedesk-install.sh
```

**3. Run it with a full rebuild.** `FORCE_REBUILD=1` makes it rebuild everything fresh — newest desktop OS, newest apps (without it, cached pieces may be reused and nothing changes):

```sh
sudo FORCE_REBUILD=1 sh elsedesk-install.sh
```

Did you choose the **Selkies** engine? Then say so again — a re-run without it switches back to the default:

```sh
sudo FORCE_REBUILD=1 STREAMER=selkies sh elsedesk-install.sh
```

It will ask for your password — the **same** access password as before (a re-run can never change it). **Your files are kept**: they live in the encrypted volume, which updates never touch.

When it finishes, **sign in again — you're on the new version.** The update already restarted everything, so there is nothing else to press.

Apps you installed yourself with **proot-apps** (the app tool from [using it](using.md)) update separately — in the desktop's terminal: `proot-apps update all`.

## In short

- Nothing updates or reboots without you.
- The server: `sudo apt update && sudo apt upgrade` now and then — or turn on auto-patching once (above).
- ElseDesk: save your work → download the installer again → run with `FORCE_REBUILD=1` → sign in again.
- The panel reminds you when the software is getting old.
