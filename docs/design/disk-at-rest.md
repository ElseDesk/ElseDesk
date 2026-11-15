# Disk at rest — what's encrypted, what leaks, and why it's still safe

> ⚠️ **AI-generated document, not yet reviewed by a human maintainer.** The measurements are real and reproducible (method at the end); treat the prose with care until this note is removed.

Your files live in the **encrypted home** (`/config`, gocryptfs). But the desktop is a Docker container, and anything it writes **outside** that home can land on the host disk in the clear. This is the measured detail behind `architecture.md` §6.6 (the leak-path map) and the "writable layer" note in `SECURITY.md`. It exists so an auditor — or a careful user — can see exactly what is and isn't protected, and check it themselves.

A little vocabulary:
- **Writable layer** — the private scratch space Docker gives each container for any path that is not a volume or a tmpfs. It lives on the host disk, **unencrypted**.
- **tmpfs** — a folder that lives in RAM, never on disk. `/tmp` and `/run` are tmpfs.
- **Unlink vs shred** — "unlink" removes the *name* so the file is gone from the filesystem; the *bytes* stay on disk until reused. "Shred" also overwrites the bytes.

## The short version

- **Your content is encrypted.** Documents, browser history, downloads → the encrypted home, and they never leave it (measured with canary strings: zero hits outside).
- **What leaks is activity metadata and two internal secrets**, not user files: the RDP log, a record of any `apt install`, the internal RDP account's password, and the desktop's Docker stdout log.
- **A seized or rebooted box comes up locked; a duress login boots a clean empty desktop.** The traces are never mounted or shown by either. They only ever help a **forensic lab that images the raw disk** — the one attacker `SECURITY.md` already says we do not defend against. So neither promise we make is broken by them.

## Where your data lands

```
             ┌──────────────────────── the desktop container ───────────────────────┐
             │                                                                        │
  your files │   /config  ──────────►  ENCRYPTED HOME (gocryptfs)      on disk: ✅ ciphertext
             │                                                                        │
  scratch    │   /tmp, /run  ───────►  tmpfs                           on disk: ✅ never (RAM)
             │                                                                        │
  traces     │   /var/log, /etc,  ──►  WRITABLE LAYER                  on disk: ⚠️ plaintext
             │   /var/lib, /keylock                                    (metadata, not files)
             └────────────────────────────────────────────────────────────────────────┘
                                                                        │
  Docker itself (not our code):  config.v2.json  ──────────────────────┘  ⚠️ plaintext
                                 (holds the internal RDP password)          (internal secret)
```

## What is unencrypted on the host while the desktop runs (measured)

| What | Size | What it reveals |
|---|---|---|
| `/var/log/xrdp.log` | ~1.9 MB | Connection times, disconnects, keyboard-control events, codec — **when and how** the desktop was used. Not keystrokes, not screen pixels. |
| `/var/log/xrdp-sesman.log` | ~5 KB | Session-manager start/stop. |
| `/etc/shadow`, `/etc/passwd` | small | The internal RDP/SFTP account (`abc`) and its password **hash**. |
| `/etc/xrdp/{cert,key}.pem` | small | The desktop's RDP TLS keys (regenerated per container). |
| `apt`/`dpkg` records under `/var/lib` | up to ~100 MB | A full record of anything installed with `apt`. |
| desktop Docker stdout log | capped 512 KB × 1 | s6 startup noise; no session content. Hard-capped by ops. |
| `config.v2.json` (Docker) | small | The internal `RDP_PASSWORD` in **cleartext** — an internal-only secret, never internet-reachable. |

User content is **not** here: Firefox writes its whole profile (history, cache) into the encrypted home, and the home's canary string produced **zero** hits in the writable layer.

## After Lock or destruct: unlinked, not shredded

Lock and destruct both remove the desktop container, so its writable layer is **unlinked**. But "gone from the filesystem" is not "gone from the disk". On a normal server disk the freed bytes sit in free space until something reuses them:

| Disk / mount | After a plain delete |
|---|---|
| ext4, **default** (`nodiscard`) — the usual VPS case | **Bytes remain** (still recoverable from the raw image) |
| ext4 + manual `fstrim` | freed bytes zeroed |
| ext4 mounted with **`discard`** (online trim) | zeroed on delete |

So on a default VPS, recovering the traces needs raw-disk forensics — the attacker we already say we don't stop.

## Who can read what — mapped to the threat model

| Situation | Can they read the traces? | In our threat model? |
|---|---|---|
| Box **running + unlocked**, attacker gets root / the Docker socket | **Yes** — live, and also the decrypted home | No — a live unlocked box is game over regardless |
| Box **powered off / rebooted / seized**, attacker boots it | **No** — it comes up **locked**; nothing mounts the traces | ✅ Yes — and the promise **holds** |
| **Coercer forces the duress password** | Sees a **clean empty desktop**; old traces are unlinked, not shown | ✅ Yes — and the promise **holds** |
| **Forensic lab images the raw disk** | **Yes** — can carve unlinked bytes: "a desktop ran, installed X, at these times", plus the internal RDP password | ❌ No — explicitly out of scope |

The leak is metadata, and it only bites the one attacker we already say we do not stop.

## Hardening — done, and planned

**Done:**
- `/tmp` and `/run` on tmpfs (RAM); the desktop's Docker log hard-capped (512 KB × 1).
- Everything above disclosed plainly in `SECURITY.md`.

**Planned (see `ROADMAP.md`):**
- **Read-only desktop root** — so nothing *can* land outside the encrypted home. Wired as `DESKTOP_READONLY_ROOT`, but **off**, because the current desktop image **does not boot** read-only: its init writes to scattered root paths (`/etc/xrdp` regenerates TLS keys and needs its seeded config, `/etc/ssh` host keys, `/etc/passwd`+`/etc/shadow`, a `/keylock` marker at `/`), and Docker's tmpfs can't `tmpcopyup` to preserve seeded files. Making it work needs image changes, not a config flip — it lands with the own-image project, before real use.
- **Encrypt the traces too** — an ephemeral-key `dm-crypt` volume for the desktop's scratch (random key per boot, held only in RAM, never written — so a reboot crypto-shreds the old traces), or a full-disk LUKS tier. This is the roadmap's forensic-grade tier, after the audit.
- **A desktop disk quota** — today there is none, so a runaway desktop can fill the host disk with plaintext traces. Pairs naturally with the storage-encryption work.

## How to reproduce

Read-only inspection of the running desktop (`docker diff`, `docker inspect`, and reading the host's Docker storage through a throwaway container with the host root bind-mounted read-only), plus a throwaway desktop from the same image driven like a real user (browse, write files inside and outside the home, `apt install`), then grep the host disk for canary strings. The residue test uses a small loopback ext4 image to check whether a plain delete removes the bytes. No writes to the product stack, no `exec` into product containers.
