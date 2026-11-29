# Architecture

Companion to [`requirements.md`](requirements.md) (the WHAT). This file is the **HOW**: complete enough to rebuild the whole thing from scratch, and it tracks the running build — if the code and this file disagree, one of them has a bug.

## 1. Design rules (why the shape is what it is)

- **The code that faces the internet has no power; the code with power has no network.** This one sentence is the security model; everything below serves it.
- **The OS is generic and disposable; everything personal lives in the encrypted home.** The desktop image is identical for every user, and the container is created fresh at every unlock and deleted at every lock — at rest the box holds only ciphertext plus a generic image. Everything the user chooses — files, settings, apps — must land in the home. This is why `apt install` is temporary by design, and part of what keeps duress honest: a fresh empty home on the same generic OS looks like a new install.
- **TypeScript everywhere we can** (strict), so the security code stays reviewable by everyone who works on it. One deliberate exception: the Guacamole auth extension, in Java (§5.3).
- **Dependencies are a judgment call, not a taboo — weigh both sides.** A dependency is attack surface. But so is every line we hand-roll to avoid one, and ours is less tested and never publicly audited. Prefer the standard library; when a package clearly cuts risk or boilerplate, take the smallest well-known one and **pin** it. Weigh by blast radius: the privileged core (ops) and the web-facing gate get the most scrutiny; the run-once CLI gets more room; dev/test-only tooling is the loosest. Today the gate and ops run on Node's standard library alone — zero runtime JS dependencies; even the password hash is Node's built-in scrypt.
- **Everything builds from readable source** on the user's box (`docker compose build`). Off-the-shelf images are pulled **pinned** (§9), never "latest".
- **Plain server-rendered HTML** for the gate's pages. One 6-line static script is the only client-side JavaScript in the product (§4.2), allowed by CSP hash.
- **Status must never reveal a wipe.** Every state, log line, and timing is identical for a normal and a duress login.

**Why the split, when one merged app would be simpler.** Merging would not make bugs rarer — it changes what our most likely bug costs. A logic bug in the split gate is bounded: no password → no key → no data, and the wipe logic is out of reach. The same bug in a merged app shares a process with the Docker socket, which is root on the host — and root can make the duress wipe *lie* (a no-op that looks real) and can log the password to disk, breaking "a seized box reveals nothing" retroactively. The split is also the one claim a user can check without trusting us: `docker inspect` the gate — no Docker socket, no `/dev/fuse`, `cap_drop: ALL`. (Precedent: OpenSSH privilege separation. Counter-example: the consumer-NAS "web admin runs as root" design, the most-exploited category on the internet.)

## 2. Shape

One Docker host. Private Docker networks. The browser only ever talks to Caddy.

```mermaid
flowchart LR
    B([browser]) -- TLS --> C["Caddy"]
    C -- "forward-auth" --> G["gate"]
    C -- "proxy (valid session)" --> S["streamer module"]
    G -. "command files" .-> M[("mailbox (RAM)")]
    M -. "consumed 1-at-a-time" .-> O["ops"]
    O -- "docker socket + gocryptfs" --> V[("encrypted data volume")]
    S --- D["desktop"] -- "home = /config" --> V
```

| Piece | What | Ours? | Faces internet? | Power |
|---|---|---|---|---|
| **Caddy** | TLS, one auth check, proxy | config only | **yes — only this** | none |
| **Gate** | login, session, panel | TS | via Caddy | drop mailbox files; read status + hashes |
| **Ops** | unlock / wipe / desktop lifecycle | TS | **no listener at all** | Docker socket + gocryptfs |
| **Mailbox** | RAM-only file bridge gate→ops | protocol ours | no | — |
| **Streamer** | desktop → one web endpoint | off-the-shelf + glue | via Caddy | sees the session |
| **Desktop** | the user's Linux session (Ubuntu + XFCE) | our recipe on a 3rd-party base | no inbound; internet **egress** | sees the unlocked home |
| **Data volume** | the user's encrypted home | — | no | — |
| **mount-init** | one-shot host mount prep | 20-line script | no | briefly root-on-host |
| **CLI** | interactive setup | TS | no | writes config + hashes |

## 3. The mailbox (the only bridge between web and power)

A **tmpfs** (RAM-only) Docker volume (16 MB) mounted by gate and ops. The gate can only **drop command files**; ops consumes them and writes status back. Ops never listens on any socket, so nothing can attack it over the network. File layout:

```
<mailbox>/cmd/<id>.json      a command — written by gate, deleted by ops when handled
<mailbox>/status.json        current status — written by ops, read by gate
<mailbox>/result/<id>.json   ops' answer to a command that needs one
```

### 3.1 Queue rules

- **Ids** sort by time: `<15-digit zero-padded epoch-ms>-<6 random bytes hex>`. Ops processes the earliest first, strictly **one at a time** — privileged actions must never overlap.
- **Consumed on read:** ops deletes the file, *then* acts — exactly one attempt per command. A failing command is reported (status `error`; for lock also a result file) and never retried, so a broken command can never sit at the head of the queue and block it.
- Ops never retries a command. Where a retry is genuinely needed — a busy unmount during lock — it lives *inside* that handler (lock's escalation pass, §6.3), not in the queue.
- **A later command can make an earlier, still-queued one pointless — then the earlier one is skipped** (consumed and logged, never run). Example: you press Restart desktop (~100 s) and then Lock immediately; without the skip, the emergency lock would wait behind the whole restart only to tear the desktop down anyway.
  - Skip pairs: `lock-now` skips a queued `lock` or `reboot`; `lock` skips a queued `reboot`. The end state is exactly what strict order would reach, just sooner.
  - Never skipped: `login` (a queued duress login must keep its wipe) and `change-password` (the gate waits on its result).
  - A command already **running** is never interrupted — the worst wait is that one in-flight command (~100 s). A malformed command file is deleted and logged.
- **All writes are atomic**: temp file in the same dir + fsync + rename, so a reader never sees a half-written file. Files are mode 0600.
- Ops **wipes the mailbox at startup**: stale commands (which may contain a typed password) die with the RAM on reboot, and are dropped on an ops restart.
- Ops notices commands via `fs.watch` plus a 1-second poll fallback (fs.watch can miss events on tmpfs); the poll doubles as ops' keep-alive.

### 3.2 The protocol

`packages/shared/src/protocol.ts` is the single source of truth. Every command is reachable from the product (login from the login form; the rest from the panel):

| Command | Fields | Effect (ops side) | Result file? |
|---|---|---|---|
| `login` | `password` (plaintext, RAM-only) | classify → unlock **or** wipe+unlock (§6.3) | no — see below |
| `lock` | — | graceful desktop stop+remove, unmount; escalates before failing (§6.3) | yes: `{ok}` |
| `lock-now` | — | immediate hard kill, unmount; same escalation | yes: `{ok}` |
| `reboot` | — | **Restart desktop**: docker-restart the same container (stays unlocked, keeps files); failure → status `error` | no |
| `restart-all` | — | **Restart everything**: lock, then bounce the streamer helpers; ends `locked` → re-login for a fresh stack | yes: `{ok}` |
| `change-password` | `slot`, `current`, `next` | verify the current **access** password, rewrap the volume key (access slot only), update the hash | yes: `{ok, error?}` |

**Which commands answer with a result file — and why.** A result file exists only where the gate must *wait for proof* before its next step: `lock`/`lock-now` (never end the session before the volume is really sealed), `restart-all` (it ends locked, so the gate waits before sending you to login), and `change-password` (the form reports precisely). `login` and `reboot` never block the gate — their outcomes arrive through status (`running` or `error`), which the unlocking page and the panel already watch. For `login` there is a second reason: every artifact on the duress path is one more thing that must stay byte-identical between access and duress forever — fewer artifacts, less to get wrong.

**Why both `reboot` and `restart-all`.** Two escalation levels, matching the two panel buttons. `reboot` (Restart desktop) is the light fix: it restarts only the desktop container — the volume stays mounted, your session stays alive, files kept. `restart-all` (Restart everything) is the hammer: it locks (desktop down, volume unmounted) and bounces the streamer helpers too, ending locked — sign in again for a fully fresh stack.

### 3.3 Status

`status.json` is ops' one output, re-published every **5 s in every state** — the heartbeat. (Status writes go through one serialized writer, and each write reads `state` and `lastLogin` together. So a heartbeat can never overwrite a fresher state with a stale one, or pair an old state with a new login.)

- `state`: `locked` | `unlocking` | `running` | `error`. **`unlocking` covers both a normal unlock and a duress wipe** — on purpose: there is no state, field, or timestamp a wipe could leak through.
- `updatedAt` — the heartbeat stamp. The gate treats a stamp older than **15 s** as "ops is not responding": the panel shows a red banner with the power-off advice.
- `lastLogin` — the id of the login command ops is currently handling. The gate waits for **its own** login's id here before routing the browser to the desktop, so a fresh login never connects into the previous desktop mid-teardown (§4.1). It is just the gate-generated command id, identical in shape and timing for access and duress, so it leaks nothing.
- `bootId` — random per ops start; lets a client notice an ops restart.
- `diskFreeBytes` / `diskTotalBytes` — host-filesystem figures, null while locked. `uptimeSeconds`. `imageBuiltAt` — drives the panel's "software age" line (local, no phone-home). `streamer`.

Failure is fail-closed: any failed command ends in `error`, and the front door lets the streamer through only on `running` (§4.1). On `error` — or ops not responding — a logged-in user is sent to the **panel**, where the failure and the recovery buttons are; there is no separate dead-end error page.

**The trust rule:** ops **re-derives access-vs-duress from its own copy of the hashes**. It never trusts the gate's classification. A compromised gate can replay passwords it saw, but it cannot *cause* a wipe without the real duress password.

**Why a file mailbox and not a socket server.** A unix-socket server in ops would give request/response for free — but it would put a live listener inside the privileged half and hand the untrusted side the *push*. Files keep ops on *pull*: it chooses when to read, one file at a time, from a directory it owns and wipes at startup. And login is asynchronous in any design (an unlock can take ~100 s), so a status file is needed regardless — a socket would be a second mechanism, not a replacement. (Kept through the audit; the auditor gets to re-open it.)

**The typed password crosses the mailbox as a file — why that is acceptable.** The mailbox is RAM-only (and setup warns to keep host swap off, which is what keeps "RAM-only" true), the file is mode 0600 on a volume only gate and ops mount, and ops deletes it the moment it picks the command up. The password already sits in the gate's and ops' process memory, which Node cannot reliably zero — so the mailbox file is not the weakest copy, and removing it would not remove the exposure.

## 4. The gate (web-facing, powerless)

Node stdlib HTTP server, port 8000, behind Caddy only. Zero runtime dependencies. Container hardening: `read_only` rootfs, `cap_drop: ALL`, `no-new-privileges`, tmpfs `/tmp`, internal network only, log cap 1 MB×3. It runs as root *inside* that locked box (to read ops' 0600 root-owned files); the container has no capabilities left to use.

**Why "powerless" is not quite literal — and why that's fine.** The gate mounts `creds.json` **read-only** and runs the password check (the slow hash) itself, so it can reject a wrong password instantly and only forward a *valid* login to ops — which also shields ops' one-at-a-time command loop from a guess-flood. So the gate does hold the two hashes and does perform the login check: a deliberate, accepted exception to "web-facing code holds nothing sensitive". It is safe because:

1. the gate still **cannot unlock, mount, or wipe** — and ops re-derives access-vs-duress from its **own** copy (§3.3), so the gate's view is never trusted;
2. a compromised gate already sees the *plaintext* password the moment a user logs in, so the stored hashes add little;
3. the mount is **read-only**, so a compromised gate cannot rewrite a credential to plant a backdoor password;
4. the hashes are slow scrypt hashes, expensive to attack even if leaked.

### 4.1 Routes

Every gate page hangs off one **base path** — the env value `GATE_BASE`, written **`<base>`** in everything below. With the **decoy front** (the default: setup generates a secret entrance word) the base is `/<word>`, so the gate's pages live at `/<word>/login`, `/<word>/panel`, and so on. Turning the decoy off — an explicit opt-out for a box already private behind a tunnel/VPN — makes the base empty: the same pages at `/login`, `/panel`. Full decoy design: [`design/decoy-front.md`](design/decoy-front.md).

**The desktop is at `/` in both modes.** The secret word moves only the gate's own pages, never the desktop: a logged-in user is at `https://<server>/` either way. What differs is a **no-session** request for anything that isn't a gate route (including `/`): with the decoy on it gets one **blank 404** (none of the gate's headers — indistinguishable from an empty web server); with the decoy off, a 303 to `/login`.

**The auth check — `<base>/auth`.** Caddy calls it for every streamer-bound request (§5.1); the gate answers:

- no session → the denial above;
- a session whose login the gate is still waiting on (dropped id ≠ `status.lastLogin`) → 303 `<base>/unlocking`, so the browser never connects into a desktop that is being torn down;
- otherwise by state: `running` → 204 (request passes); `unlocking` → 303 `<base>/unlocking`; `error` → 303 `<base>/panel`; `locked` (a session that outlived a reboot) → 303 `<base>/login`.

**The unlocking wait — `<base>/unlocking`.** An interstitial page that re-checks every 1.5 s (`<meta refresh>`, no JS):

- while this session's login is **not yet** stamped in `status.lastLogin`, it keeps waiting *whatever the raw state says* — one rule that covers both a first login (state briefly still `locked`) and a re-login or duress while already unlocked (the old desktop still reads `running` during teardown);
- once stamped: `running` → into the desktop (Guacamole: the entering page, §4.2; Selkies: 303 `/`); `unlocking` → keep waiting; `error` or ops-not-responding → 303 `<base>/panel`;
- `locked` with no pending login (session outlived a reboot) → 303 `<base>/login`.

The pending login id lives in gate memory only (120 s safety bound) — never in a cookie.

**The rest of the routes:**

| Route | Method | What |
|---|---|---|
| `<base>/health` | GET | liveness "ok" (no auth) |
| `<base>` (bare) | GET | the entrance, with the decoy on: typing just `/<word>` redirects to `<base>/login`. (With the decoy off the bare base is `/` itself, which is not a gate route: no session → the auth check sends you to `/login`; with a session it's the desktop) |
| `<base>/login` | GET/POST | the one login form. POST: rate-limit → classify against `creds.json` → on access **or** duress: drop `login`, mint the session, 303 `<base>/unlocking` — identical UX for both. Wrong password → generic 401 |
| `<base>/logout` | POST | end the session (POST-only, so a cross-site GET can't sign you out) |
| `<base>/status` | GET | status JSON (session required) |
| `<base>/panel` | GET | status + controls (session required); auto-refreshes (4 s) while something is in flight, else a snapshot with a Refresh button; red banner on `error` or a stale heartbeat |
| `<base>/panel/lock`, `/lock-now` | POST | drop the command, **wait ≤20 s for its result**: ok → end session → login; `{ok:false}` → keep the session, red notice with the next step; no answer → neutral "still locking". Never claims locked without proof |
| `<base>/panel/reboot` | POST | Restart desktop → back to the panel with a notice |
| `<base>/panel/restart-all` | POST | Restart everything: **wait ≤30 s**, ends `locked` → login; failure → red notice |
| `<base>/panel/password` | GET/POST | change-password form → command → wait ≤12 s for the result. New password min 8 chars |

One small flag: a visit that began at `<base>/panel` carries `?panel=1` through the login form and, on success, lands back on the panel — a boolean mapped to that one fixed path, never a redirect target.

### 4.2 Session, pages, headers

- **Session = one opaque 256-bit token in gate memory.** A login mints a new token and **supersedes** any previous one — exactly one active session. Constant-time compare. No signing, no server-side expiry: it ends on Sign out, Lock, or a gate restart. Browser close normally drops the cookie too, but a browser's "continue where you left off" can restore it — Lock is the boundary that counts.
- *Why no idle timer:* the disk is what needs protecting, and **Lock** does that. (Caddy's forward-auth also drops `Set-Cookie` on proxied responses, so a sliding expiry could never refresh through the desktop.)
- Cookie: `sid`, `HttpOnly`, `SameSite=Lax`, `Secure` when the request came over HTTPS, `Path=/`, no Max-Age. Name and value carry **nothing** — a duress session is byte-identical to a normal one.
- **Rate limiter:** in-memory, per client IP. The IP is read from the `X-Forwarded-For` header's **last** entry — the one Caddy itself appended — because everything earlier in that header is client-supplied and could be forged to dodge the limit. The budget: 5 tries when fresh; one try refills every 30 s; 15 straight failures → a 15-minute lockout; a success clears the record; memory is capped at 10 000 tracked IPs.
- **Pages are plain HTML + inline CSS**, no framework, unbranded. Controls are form POSTs; polling is `<meta http-equiv=refresh>`.
- **The one script — the Guacamole entering page.** Entering the desktop serves a tiny page (not a 302) that runs 6 static lines of JS — delete `GUAC_AUTH*` localStorage keys and any non-JSON `GUAC_*` value, then `<meta refresh>` into `/`. It exists because old builds could leave a literal `"undefined"` in localStorage, which white-pages Guacamole 1.6.0 at boot — and only the browser can clean its own localStorage. The CSP allows exactly this script **by sha256 hash**, computed from the source at startup. It may no longer be needed now that the header re-authenticates every request — verifying that (and then removing the script) is on the roadmap; until verified, it stays.
- **Headers on every gate page:** `CSP: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; connect-src 'self'; script-src 'sha256-<the one script>'`, plus nosniff, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, COOP `same-origin`, `Cache-Control: no-store`. Caddy adds HSTS (max-age 1 year) and strips `Server` and `Via`. **The decoy response carries none of these gate headers** — nothing to tell it from an empty web server.

## 5. The front door and the streamer slot

### 5.1 Caddy (the only exposed thing)

One Caddyfile serves every deployment mode; setup writes environment variables and Caddy substitutes them at start. Caddy's remote-control API is off (`admin off`).

- `SITE_ADDRESS` — `:80` (local mode) or a hostname (own domain / sslip.io → automatic Let's Encrypt). `TLS_LINE` — empty (auto), `tls internal` (self-signed), or `tls <email>` (ACME email).
- `GATE_BASE` — `""` or `/<word>` (§4.1); inside the Caddyfile it appears as the placeholder `{$GATE_BASE:}`, filled in at start. Caddy also strips `Server` **and** `Via` from every response, so the decoy carries no proxy fingerprint.
- **The gate's paths** (`<base>/login`, `<base>/logout`, `<base>/panel`, `<base>/panel/*`, `<base>/unlocking`, `<base>/status`, `<base>/health`, and the bare `<base>` entrance) route to the gate and are always reachable — the login page itself needs no auth. They are listed explicitly, not as a `/<word>/*` subtree, so no chosen word can ever swallow a desktop path.
- **Everything else** goes through forward-auth, expanded by hand: a GET subrequest rewritten to `<base>/auth`, with the `Upgrade`/`Connection` headers **stripped** (a WebSocket upgrade must not confuse the auth check). 2xx → proxy the original request to `STREAMER_UPSTREAM`, **setting** `Remote-User: {$STREAMER_USER:elsedesk}`; anything else (the 303, or the decoy 404) is returned to the browser **as-is** — that relay is the whole decoy mechanism, and all mode logic stays in the gate.
- *Why set-only for `Remote-User`:* a plain `header_up` **replaces** any client-sent value, so the header cannot be forged from outside. (Never combine delete+set of the same header — a Caddy quirk silently drops it.)

### 5.2 The module contract (what any streamer must satisfy)

1. **One endpoint.** Exactly one internal `host:port` serving page + WebSocket.
2. **No own login.** The chassis authenticates; the module trusts it.
3. **Readiness.** The desktop image SHOULD define a Docker `HEALTHCHECK` on its serving port(s); ops holds the session in `unlocking` until `healthy` (a fast client dialing before the desktop listens would abort the connection). No healthcheck → ops falls back to "container is running".
4. **Data contract.** The desktop mounts the shared volume as the user's home at `/config`, uid **911**, so data and apps survive a streamer swap.
5. **Destruct contract.** Tolerate destroy + recreate + volume wipe at any moment. No important state outside image + home.
6. **Egress contract.** Only the desktop gets internet. Helper containers get none. Only Caddy publishes a port.

Anything obeying this can slot in later (KasmVNC is the documented third option).

### 5.3 Guacamole module (the default)

Three containers + our extension:

- **Desktop** (`elsedesk-desktop-guac`, built from `streamers/guacamole/desktop/`): `FROM docker.io/linuxserver/rdesktop:ubuntu-xfce` — Ubuntu + XFCE + xrdp + a working Firefox; account `abc`, uid 911, home `/config`.
  - *Why this base and not our own:* a hand-built ubuntu+xrdp attempt broke the browser and dropped file transfer; this base works. Honest trade-off: the tag is **rolling** (upstream offers no version pins) and the image is **deprecated upstream** — an accepted alpha risk; our own image is on the roadmap, before real use.
  - We add exactly one thing: `openssh-server` + an init script that sets `abc`'s password from `RDP_PASSWORD` and starts an **internal sshd** (port 22, never published). File transfer rides SFTP because this xrdp is built without FUSE, so RDP drive redirection cannot work.
  - `HEALTHCHECK`: TCP-connect to 3389 **and** 22, every 2 s.
- **guacd** `guacamole/guacd:1.6.0@sha256:8974eaa9…` — the proxy that speaks RDP to the desktop and Guacamole's wire protocol to the web app. No internet.
- **Web app** (`elsedesk-guacamole`, built from `streamers/guacamole/web/`): stock `guacamole/guacamole:1.6.0@sha256:f344085e…` + **our auth extension** + a fail-fast entrypoint (requires its env; deletes any stray `user-mapping.xml`, which would silently re-enable file auth). No internet. Serves at `/`.
- *Why the pin looks like this:* 1.6.0 is simply the current maintained line (staying on it matters — it carries the fix for CVE-2024-35164, a code-exec hole in guacd, the piece that must survive a hostile desktop). The digest makes the pin immutable, and it must be the multi-arch **index** digest so amd64 servers and arm64 dev machines get the same pinned bytes.

**Auth = our one-class Guacamole extension** (`streamers/guacamole/web/ext/`, `ElseDeskAuthProvider`, ~100 lines of Java plus a small pom and manifest, compiled from source during the image build by a digest-pinned Maven):

- WHO: the request must carry `Remote-User` equal to `GUAC_USER` (default `elsedesk`). Only Caddy can set that header (§5.1), and only after the gate approved the session. No header / wrong value → `null` → **fail closed** (it is the only auth provider loaded).
- WHAT: the single RDP connection, built from env: host/port/user/password (the CLI generates the password), `security=any`, `ignore-cert`, display auto-resize, **SFTP enabled** to the same host (port 22, root `/config`, uploads → `/config/Desktop`).
- The web app completes the story: with no valid session it POSTs empty credentials, the header authenticates that invisibly, and with exactly one connection it **auto-connects**. So login, reload, a typed bare `/`, back-to-desktop, and even a Guacamole-container restart under an open tab all land on the desktop with no visible login — and there is **no token in any URL, ever**.
- *The honest costs:* auth code in Java (against our one-language rule), a second supply chain (Maven Central, provided-scope only, a 4.4 KB jar), and a recompile per Guacamole bump.

**Networks:** web app on `app`+`guac`; guacd on `guac`+`desklink`; desktop on `egress`+`desklink`. The desktop shares a network **only with guacd** — it cannot reach Caddy, the gate, or the web app, so it cannot present a forged `Remote-User` to anyone.

### 5.4 Selkies module (experimental)

One container (`elsedesk-desktop-selkies`, from `streamers/selkies/`): `FROM docker.io/linuxserver/webtop:ubuntu-xfce` (XFCE + Selkies streaming on :3000, no inner login) + firefox-esr, thunar, xfce4-terminal, and a `flatpak` package that the product does not use (a leftover; drop it when the image is next touched — the supported app paths are proot-apps and portable apps). Same home/uid contract; `HEALTHCHECK` on :3000. Caddy proxies straight to the desktop's :3000 after forward-auth, over a dedicated **`streamlink`** network joined by caddy and the desktop **only** — the desktop is deliberately *not* on the gate's `app` network, so a compromised desktop cannot reach the gate to spoof `X-Forwarded-For` past the rate limit. Honest notes: Selkies streams from **inside** the desktop, so the desktop must keep internet (no egress-blocked-helper property), and it idles at ~20% of a core. Both are reasons it is not the default.

## 6. Encryption + the mount model

### 6.1 gocryptfs and the on-disk layout

**gocryptfs** (an encrypted overlay filesystem, FUSE-based): the **cipher dir** on disk holds ciphertext + `gocryptfs.conf` (the master key, wrapped by a password-derived scrypt key). Mounting with the password exposes plaintext at the **mountpoint**; plaintext exists only in RAM/kernel.

Layout on the host (`DATA_HOST_DIR`, default `/var/lib/elsedesk/data`):

```
<data>/cipher/   ciphertext + gocryptfs.conf   ← the only thing that persists
<data>/plain/    the mountpoint (empty when locked)
```

### 6.2 How the mount reaches the desktop

The data dir must be a **shared mount** on the host, or a mount made inside ops would be invisible to the desktop. `mount-init` — a one-shot, `privileged`, `pid: host` alpine container — enters the host mount namespace, runs `mount --bind dir dir && mount --make-rshared dir`, and exits (idempotent; re-run on every `compose up`; on a hardened host you can run that line in setup instead and drop the container). Ops binds the dir `rshared` at **`/mnt/elsedesk`**; the desktop is created **after** the mount with an `rslave` bind of `<data>/plain` at `/config` — it sees plaintext while the disk only ever holds ciphertext. Ops needs `SYS_ADMIN` + `/dev/fuse` + apparmor unconfined for the FUSE mount, and mounts with `-allow_other` (uid 911 must read it).

*Why the mountpoint sits under `/mnt`:* recent Ubuntu ships an AppArmor profile on `fusermount3` that allows FUSE mounts only to an allow-list of mountpoints (`/mnt/**` is on it; our original `/data` was not). The profile attaches by binary path on exec, so it applies even inside an `apparmor:unconfined` container. Found on a real Ubuntu host; Docker Desktop has no AppArmor, so it never shows locally.

### 6.3 The flows

All in `packages/ops/src/lifecycle.ts` — ops decides everything itself:

- **Login (access), first ever:** `gocryptfs -init` the cipher dir keyed to the typed password → mount → chown the mountpoint to uid 911 → create + start the desktop → wait healthy → `running`.
- **Login (access):** mount (gocryptfs exit code 12 = wrong password → refused) → desktop up → `running`.
- **Login (access) while still unlocked** — the "sign out, sign back in, continue your work" path: if the volume is mounted and the desktop running, ops **re-attaches** to that desktop instead of rebuilding it, so open apps survive.
- **Login (duress):** `shred -u gocryptfs.conf` (the only copy of the wrapped key — the data is unrecoverable from this instant) → rename the cipher dir aside (O(1)) → `-init` a **fresh** volume keyed to the duress password → mount → **rotate the credential file** (the duress hash becomes slot 0; slot 1 gets a fresh random dead hash — the file always holds exactly two slots, so its shape never changes) → desktop up → `running`. The old ciphertext is deleted **in the background** (it is already garbage). Same states, same log lines, near-identical timing as a normal login.
- **Duress while still unlocked:** ops tears down first (the same escalating teardown lock uses), then wipes + rebuilds — a busy unmount can never block a wipe. This access/duress divergence exists only in the already-unlocked case (access re-attaches, duress rebuilds); from a **locked** box (the state a seized machine is in, the one deniability is about) both run the identical path. Whether the trade is acceptable is on the roadmap.
- **Lock / Lock-now:** desktop stop (+10 s grace) or kill, remove, unmount → `locked` + result `{ok:true}`. If anything fails, a **hard pass** runs before ops reports: force-kill the desktop, then a **lazy unmount** ("detach now, finish when the last user lets go" — new opens fail at once). Only if the volume is *still* mounted does ops answer `{ok:false}` + status `error`. Honest note: after a lazy unmount, a process that already held an open file could read until it exits — but the hard pass killed the desktop first, so real holders are dead; an unkillable one is power-off territory, which is exactly what the panel then advises.
- **Reboot** (the panel's Restart desktop): docker-restart the container; no-op while locked; on failure → `error` (Restart everything is the retry).
- **Restart-all** (Restart everything): lock, then bounce the streamer helper containers (`STREAMER_HELPERS`, by compose-service label); ends `locked`.
- **Change password:** authorize with the current **access** password (checked by ops, not the gate); access slot → `gocryptfs -passwd` (rewraps the master key; seconds, no re-encryption) + new hash; duress slot → new hash only (it keys a *future* volume). Safe in any state: commands are serialized, `-passwd` works whether mounted or not, and the hash is saved only *after* a successful rewrap — a wrong password or any failure leaves both files untouched. *Honest gap:* rewrap-then-save is two steps; a crash in the moment between them desyncs login hash from volume key — a rare, recoverable lock-out (data intact), never a duress leak. Disclosed in `SECURITY.md`.
- **Ops startup (reconcile):** volume mounted **and** desktop running → keep the session (`running`); anything else → clean teardown → `locked`. This is the "a rebooted box reveals nothing" property.

### 6.4 The desktop container

Created by ops via the Docker Engine API over the unix socket (~200 lines, no client library), **not** by compose — it must be created *after* the mount and recreated per unlock; compose only builds its image (a `--profile build`, never-started service).

- Image from `DESKTOP_IMAGE`; binds only the plain dir; networks with alias = container name.
- `shm` 1 GB; `Memory` cap = bootstrap-computed (host − 1 GB) with `MemorySwap` = `Memory` (no swap for it); `PidsLimit` 4096; `CpuShares` 512 (the chassis wins under load).
- `seccomp=unconfined` + `apparmor=unconfined` — desktop apps sandbox *themselves* with bwrap (GTK's image loader, Flatpak), which needs unprivileged user namespaces; the default profiles block that (the XFCE panel crashed to a black screen without this). A defense-in-depth drop on the **desktop only**, disclosed in `SECURITY.md`; a userns-only custom profile is on the roadmap. NB: stock Ubuntu **24.04** blocks user namespaces at the *host* level even for unconfined containers, so **Selkies** renders black there. On 26.04, the one version we test, it works. Guacamole's desktop is unaffected.
- tmpfs `/tmp`, `/var/tmp`, `/run` (`rw,nosuid,nodev,exec` — the init runs binaries from `/run`).
- `RestartPolicy: no` — ops owns restarts. Recreated on every unlock → a fresh writable layer.

### 6.5 Credentials

`/state/creds.json` (a named volume, mode 0600; the gate mounts it **read-only**): `{version: 1, slots: [{hash}, {hash}]}` — slot 0 access, slot 1 duress, **position is the only role marker**.

- Hash: scrypt via Node's built-in `crypto.scrypt` (N=2^17 → 128 MiB per guess, r=8, p=1, ~250 ms), NFC normalization, both slots always verified (no short-circuit → no timing tell).
- Stored as `$scrypt$ln=17,r=8,p=1$<salt hex>$<key hex>`. The params are written out for a human reading the file, but the code accepts **exactly this literal shape** and parses nothing back from disk — raising the cost later invalidates old hashes **on purpose** (fail closed → re-run setup or change the password); no parser, no silent downgrade.
- Skipped duress = a random dead hash: "no duress", "duress set", and "post-wipe" are byte-identical shapes.
- *Honest scope:* this hash guards the **login** check; the data at rest is guarded by gocryptfs's own scrypt KDF, which a disk thief attacks directly.

### 6.6 The disk contract (what may touch the host disk)

The rule this design enforces: **everything the user creates exists on disk only as ciphertext; scratch lives in RAM; logs are capped and carry no session content.** Concretely:

| What | Must land in | Enforced by |
|---|---|---|
| User content (files, browser profile, apps) | the encrypted volume, nowhere else | the home *is* the mounted volume; verified by canary measurement |
| Desktop scratch (`/tmp`, `/var/tmp`, `/run`) | RAM (tmpfs) | ops mounts them tmpfs on every create |
| Desktop Docker log | host disk, hard-capped | ops sets `json-file`, 512 KB × 1 |
| Chassis logs (gate/ops/caddy) | host disk, capped, no session content | compose caps 1 MB × 3; one-generic-line logging |
| Host swap | nowhere (swap stays off) | desktop memory capped below host RAM; setup warns if swap is on |

Two accepted alpha exceptions, both disclosed in `SECURITY.md`: the desktop's **writable layer** (usage traces — the xrdp log, apt records, the internal RDP hash; never user files — sit on the host disk until lock/destruct unlinks them), and the internal `RDP_PASSWORD` in Docker's own `config.v2.json`. The fix for the first — a **read-only desktop root**, so nothing *can* land outside the contract — is wired as `DESKTOP_READONLY_ROOT` but **off**: today's image does not boot read-only; it lands with the own-image project (roadmap, before real use).

The contract is verified by measurement on a real box — method + full results: [`design/disk-at-rest.md`](design/disk-at-rest.md).

## 7. Networks (who can reach whom)

Each Docker network below is a private wire between exactly the listed containers; being on none of them means unreachable. "Internet?" = whether members can reach out to the world.

| Network | Internet? | Members |
|---|---|---|
| `elsedesk-edge` | yes | caddy only |
| `elsedesk-app` | no (`internal`) | caddy ↔ gate ↔ Guacamole web (never the desktop) |
| `elsedesk-guac` | no | Guacamole web ↔ guacd |
| `elsedesk-desklink` | no | guacd ↔ desktop (RDP+SFTP; Guacamole layout) |
| `elsedesk-streamlink` | no | caddy ↔ desktop (Selkies layout only) |
| `elsedesk-egress` | yes | **the desktop only** (its internet; ops creates it if missing) |

**Ops is on no network at all** (`network_mode: none`); the Docker socket is a local file. The gate has no Docker access and no internet. Only Caddy publishes ports (80/443, or 8088 in local mode). The Guacamole helpers have **no egress** — a checkable "a backdoored streamer cannot phone home" property (and a reason Guacamole is the default; Selkies cannot have it).

## 8. Setup, config, and updates

### 8.1 bootstrap.sh (the one script on the host)

POSIX shell, ~200 lines, in this order:

1. Fail fast without `/dev/fuse` (what rules out a shared-kernel "container" VPS), with a plain message.
2. Print the **host OS**; warn if it is not Ubuntu 26.04 LTS (the one version we test) — a note, not a gate.
3. Install Docker (get.docker.com) + the compose v2 plugin if missing.
4. Compute the desktop memory cap (host RAM − 1 GB, floor 512 MB).
5. Write a **systemd watchdog** (`RuntimeWatchdogSec=30`, opt-out `NO_WATCHDOG=1`) so a truly hung host reboots itself — and comes back locked.
6. **Warn** if swap is on (with the disable commands). Optional `ENABLE_AUTO_SECURITY_UPDATES=1` → unattended host security patches, auto-reboot **off**.
7. Create the state volume, build the CLI image, run **setup** interactively (§8.3).
8. `docker compose build`, then the **self-test** (§8.2), then the desktop image (`--profile build`), then `up -d`.

Every build uses `--pull` so re-runs fetch base-image security patches; `FORCE_REBUILD=1` adds `--no-cache`.

### 8.2 The host self-test

The one thing that must work is the encrypted-volume mount. Right after the chassis build — before the long desktop-image build, and before anything matters — bootstrap runs the **ops image with ops' real FUSE grants** (`docker compose run ops … selftest`): a throwaway `gocryptfs` init + mount + unmount with a random one-off password. No real data, no user password. On failure it stops with plain advice (likely an AppArmor/SELinux block or a shared-kernel "container" VPS), so an unsupported host fails **here**, not as a mystery after the passwords are set. Override: `SKIP_SELFTEST=1`.

### 8.3 The CLI (setup)

`packages/cli/`, runs in a container that is given **no Docker socket**: setup only writes files (`creds.json`, `.env`), so the process that handles your typed passwords has no power over the host — all Docker work is done by the host-side bootstrap around it.

- Prompts the two passwords **hidden** (echo off; piped stdin supported for tests); min 8 chars, typed twice; duress optional (blank = skip) and must differ from access.
- Offers the **hidden entrance** (decoy on by default): a generated secret word shown up front — Enter to accept, `r` for another, `1` for one short word, `own` to type your own, `off` for the plain `/login` layout. Writes `GATE_BASE`.
- Writes `creds.json` (the hashes — the only place the **user's** passwords touch disk, §6.5) and `.env` (config plus generated machine secrets like the internal RDP password — never a password of the user's; re-runs keep existing secrets).
- The web-address mode, from what the user provides:
  - `DOMAIN` → that hostname, with automatic Let's Encrypt.
  - a public IP → `<ip-with-dashes>.sslip.io` (free wildcard DNS), also a real Let's Encrypt cert, no signup.
  - `SELF_SIGNED=1` → `tls internal` (browser warning; last resort). `LOCAL=1` → plain HTTP on port 8088 (own machine only) — an explicit choice, never a silent fallback.
  - Bootstrap detects a candidate IP from the default route (no external call) and the CLI shows it as a **hint only — the user always types the address themselves**: on NAT'd clouds (AWS/GCP/Azure) the detected address is the private one and would bake a dead sslip.io name.

### 8.4 `.env` (written by setup, read by compose)

`ELSEDESK_STACK` (stack name, §8.5) · `COMPOSE_FILE` (chassis + `infra/compose/<streamer>.yml` overlay) · `STREAMER` · `STREAMER_HELPERS` (the helpers ops bounces on Restart everything; empty when the desktop *is* the streamer) · `SITE_URL` (the full browser URL incl. the entrance) · `GATE_BASE` (§4.1) · `DATA_HOST_DIR` · `SITE_ADDRESS` · `TLS_LINE` · `HTTP_PORT`/`HTTPS_PORT` · `DESKTOP_*` (name, mem, pids, cpu, shm, readonly-root flag) — plus per-streamer wiring: Guacamole → `DESKTOP_IMAGE`, `DESKTOP_NETWORKS`, `STREAMER_UPSTREAM=guacamole:8080`, `GUAC_USER`, `RDP_USER`/`RDP_PASSWORD` (generated, kept across re-runs), `RDP_HOST`, `CONN_NAME`, `DESKTOP_EXTRA_ENV`; Selkies → image, networks, upstream `<stack>-desktop:3000`.

### 8.5 Parallel stacks (`ELSEDESK_STACK`)

Every project / network / volume / container name, plus the host data dir, derives from one variable `ELSEDESK_STACK` (default `elsedesk`). Set it — with its own ports and env file — and a second, fully isolated stack runs beside the first: `ELSEDESK_STACK=elsedesk-test HTTP_PORT=8090 sh scripts/dev/dev-up.sh`. This exists **for automated QA** (the e2e tests get a throwaway stack without touching a dev one); production runs the single default stack, and `bootstrap.sh` and the guide's recipes operate on that default only. With `ELSEDESK_STACK` unset, nothing changes.

### 8.6 Updates + the installer

**Updates are manual:** re-download and re-run the installer (idempotent, §8.1), then **Restart everything** from the panel to switch to the fresh image. No phone-home; the panel's "software age" (from the image's build date) is the staleness nudge, with a "consider updating" line after 30 days. Host OS: manual `apt upgrade`, or the opt-in auto-patcher (§8.1).

**The self-contained installer** (`scripts/release/make-installer.sh`): one shell script embedding the tracked source as a base64 tarball; on the box it self-extracts to `/opt/elsedesk` and runs `bootstrap.sh`. Needs only curl + tar — no git, no tokens. `scripts/dev/dev-up.sh` / `dev-down.sh` are the same flow for a local machine (localhost:8088, `LOCAL=1`).

**Releases:** a maintainer runs the release workflow (`.github/workflows/release.yml`) with a version number. It takes the newest commit on `main`, checks that CI passed on it (e2e included), builds the installer from it, and creates the tag and the release — with a SHA-256 checksum — in one step. Every release is **latest**, the one the install command downloads. Versions stay `0.x` until the security audit. *Why CI:* the installer must be exactly the reviewed code on `main`; a laptop build could carry uncommitted edits. How-to: `docs/dev/release.md`.

## 9. Version pinning (tiered, deliberate)

How to read the table: the more a piece is exposed, privileged, or session-seeing, the harder it is pinned.

| Tier | What | Pin |
|---|---|---|
| **Critical** (exposed / privileged / crypto / sees the session) | Caddy | `caddy:2.11.4` (exact tag) |
| | gate/ops/cli base | `node:22.23.1-slim` (exact tag) |
| | Guacamole web + guacd | `1.6.0` **@ multi-arch index digest** (verified in a real browser) |
| | Maven build stage | `maven:3.9-eclipse-temurin-21` @ digest |
| | gocryptfs | distro build, **build fails if major < 2** |
| | npm deps | exact via committed `package-lock.json` + `npm ci` (runtime deps: **none**; dev-only TypeScript toolchain) |
| **Everything else** | mount-init | `alpine:3.22` |
| | desktop bases | `docker.io/linuxserver/rdesktop:ubuntu-xfce`, `webtop:ubuntu-xfce` — **rolling tags, unpinned** (upstream offers no version tags; accepted alpha risk — own image on the roadmap) |

Bumps are deliberate: one variable per commit, re-verify pixels in a real browser. Digest pins must be the multi-arch **index** digest, or the other CPU architecture breaks.

*Why the desktop bases come from Docker Hub, not lscr.io:* lscr.io (LinuxServer's own address) forwards every request to GitHub's registry (ghcr.io). There, all LinuxServer images share one limit of 44,000 requests a minute, for everyone in the world. At busy moments a pull gets `429 Too Many Requests` and the install stops. Pulling from ghcr.io directly hits the same limit. Docker Hub has the same images (same digests), does not rate-limit LinuxServer's images today, and every install already pulls from it — so this adds no new service. The cost: if LinuxServer ever stopped publishing to Docker Hub, the bases would quietly stop getting patches (a check for that is on the roadmap).

## 10. Lifecycles (what happens when)

- **Install:** §8. First visit → login → *the first unlock initializes the volume*.
- **Login → desktop:** POST `<base>/login` → command + session cookie → `<base>/unlocking` (spinner) → ops: mount → desktop up → healthy → `running` → gate: entering page (Guacamole) or 303 `/` (Selkies) → Caddy forward-auth (204) + `Remote-User` → the streamer serves the desktop.
- **Reload / typed `/` / back-to-desktop / streamer restart:** forward-auth passes on the live session; the header re-authenticates Guacamole invisibly (§5.3). Never a second login screen.
- **Every reboot (host or container) comes up locked** — ops reconcile (§6.3). This is a feature: a stolen, rebooted box reveals nothing. After a **host** reboot the compose services auto-start (`restart: unless-stopped`); the one-shot mount-init does not re-run, and on systemd hosts `/` is shared by default so the propagation still works — covered by the e2e suite's real host-reboot test on a VPS.
- **Gate restart:** the in-memory session dies → sign in again (the desktop is unaffected). **Ops restart mid-session:** expect to end up **locked** (the guide says so too). Reconcile keeps a session only when it sees the volume mounted and the desktop running; whether a dead gocryptfs mount can still *read* as mounted — and reconcile then keep `running` over a dead home — is untested on a real host (on the roadmap).
- **Stuck desktop:** the panel loads regardless (it is the gate, not the desktop) → Restart everything. Truly hung host → the systemd watchdog reboots it → comes back locked.
- **Backup / restore:** copy the cipher dir off-box; restoring it onto a fresh install (same password) mounts as-is.
- **Upgrade:** §8.6. **Removal:** a copy-paste recipe in the guide.

---

*Anything you cannot rebuild from this file + `requirements.md` is a bug in the docs — fix the docs.*
