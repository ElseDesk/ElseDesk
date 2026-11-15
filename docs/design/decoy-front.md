# Decoy front — design & decisions

> ⚠️ **AI-generated document, not yet reviewed by a human maintainer.** The feature it describes is shipped and tested; treat the prose with care until this note is removed.

**Status: shipped, on by default.** This is the in-repo design record. Background: `SECURITY.md` → "Try to recognize ElseDesk"; the open follow-ups are in `ROADMAP.md` → "Hidden-entrance follow-ups".

---

## 1. What this is

A secret **entrance prefix** that hides the ElseDesk application signature. One setting, `GATE_BASE`:

- **Decoy on (`/<word>`, the default at setup).** The gate moves under a secret word — `/<word>/login`, `/<word>/panel` — and **every other path, including `/`, returns one blank 404**. To a scanner the box looks like an empty web server: no login page, no redirect, no product headers, nothing to fingerprint. Setup **generates a word by default**, because the common deployment is public HTTP.
- **No decoy (`""`, an explicit opt-out).** The gate sits at the root: `/login`, `/panel`; a stranger who hits `/` is sent to `/login`, like a normal login-walled site. For a box that is already private another way — a tunnel or a VPN.

**Scope — a light "don't be trivially enumerable" layer.** It does NOT make the box invisible: the TLS certificate still puts the IP in Certificate Transparency logs, and the TLS handshake still fingerprints as Caddy. Real hiding is the roadmapped WireGuard-only mode. What the decoy removes is the *application* signature (the login page bytes, the CSP pinned-hash, the paths, the 303-to-login) — the thing that would let one scanner query list every install. A long custom word does make the app effectively unreachable to a remote hunter who only has the IP — but the word is only as secret as the URL, and the password + encryption stay the real boundary.

---

## 2. The shape

The desktop/streamer owns `/` (architecture §5.2). The gate owns a small, fixed set of named paths: `login`, `logout`, `panel` (+ `/panel/*`), `unlocking`, `status`, `health`, and the internal `auth`. `GATE_BASE` is put in front of them:

| Request (no session) | No decoy (`GATE_BASE=""`) | Decoy (`GATE_BASE="/w"`) |
|---|---|---|
| `/login`, `/panel`, … | the gate serves it | **blank 404** (the names only exist under `/w`) |
| `/w/login`, `/w/panel`, … | — | the gate serves it |
| `/w` (bare entrance) | — | 303 → `/w/login` |
| `/` or any other path | 303 → `/login` | **blank 404** |

With a session, `/` and streamer paths pass forward-auth and reach the desktop in **both** modes — logged-in behavior is unchanged. Reaching the panel is by its URL (`/w/panel`); reaching it *from* the desktop is a roadmap item (§9).

**Listing the gate's exact paths (not a `/<word>/*` subtree) is deliberate:** no chosen word can ever swallow a desktop path, so **no blocklist is needed** (§5), and it is the same mechanism in both modes.

---

## 3. Decision — the decoy vs redirect choice lives in the gate

Caddy's forward-auth returns the gate's non-2xx auth answer to the browser **as-is** (this is where today's 303-to-login already comes from). So:

- **No decoy:** the gate's `/auth` returns `303 → /login` on no session. Caddy relays it.
- **Decoy:** `/auth` returns a **bare 404** (the decoy). Caddy relays it.

Caddy stays a dumb relay; all mode logic is in the gate (TypeScript, testable), and one Caddyfile serves every mode. (Two Caddyfiles / `handle_response`+`copy_response` were rejected — more Caddy logic for no gain; the toggle has to live in the gate anyway.) Proven on a synthetic stack + the real stack (§8): a non-2xx from the gate relays status + headers and does **not** fall through to the streamer.

---

## 4. Decision — the boring response is an empty 404

Measured against stock `caddy:2.11.4` (the brief asked for this), plain HTTP:

```
Stock caddy, unknown path               Our decoy (/, /login, /random, /favicon.ico, …)
----------------------------------      -----------------------------------------------
HTTP/1.1 404 Not Found                  HTTP/1.1 404 Not Found
Server: Caddy                           Content-Length: 0
Date: …                                 Date: …
Content-Length: 0                       Strict-Transport-Security: max-age=31536000;
(empty body)                            (empty body)
```

**Chosen: empty 404** — what a real "server up, nothing here" box returns for an unknown path; the same for `/` and every path; no body to fingerprint. (Empty-200 is odd for unknown paths and needs extra Caddy logic; a fake welcome page while we run Caddy reads as *more* suspicious.) The difference from a stock 404 is only: we **drop `Server`** and **add HSTS** (a generic "server has HSTS" signal, on much of the HTTPS web — kept for simplicity, and applied globally so the decoy and the real gate match). `reverse_proxy` also adds `Via: 1.1 Caddy`, which we **strip** (`header -Via`). Residuals we can't hide (header order; HTTP/2 lowercasing) are generic proxy traits, not product-specific.

---

## 5. Decision — the generated word, and what we deliberately DROPPED

**Generator (`packages/shared/src/prefix.ts`, `suggestPrefix`):** a ~15-line consonant-vowel generator — 16 consonants + 5 vowels, picked with a crypto RNG, alternating C-V-C-V… The output is pronounceable *nonsense* (`bakolus-tinaraf`). No wordlist, no dependency, no bit-packing. Two 7-letter words ≈ **46 bits** (the default); one 8-letter word ≈ **25 bits** (the weaker `1` option). At an aggressive ~10k probes/sec, 46 bits is centuries; 25 bits is minutes — hence the `1` tier is honestly labeled as weak.

**Validation (`validateWord`):** the word must be a URL path segment that survives unchanged through the browser, Caddy (matcher *and* config file), the gate, and `.env` — the URL **"unreserved" set**: letters (any case), digits, and `- . _ ~`. **No length floor and no shape rules** — the user picks freely (a short word is weaker, but that's their call; the generated default is strong, the password is the real wall). Two carve-outs: `.`/`..` are refused (URLs collapse them, breaking the route); uppercase is allowed but the path is case-sensitive, so setup warns to type it exactly. Spaces and other punctuation are refused because they get re-encoded or are special downstream — that would break the route or stop Caddy from starting.

Deliberately **NOT** built (kept off for MVP simplicity / auditability — see the roadmap):

- **No wordlist.** Memorable *real* words need one; that's the roadmap revisit. The MVP generator is dependency-free nonsense, and `own` lets a user type a memorable phrase now.
- **No blocklist.** With the path-list routing (§2) no word can shadow the desktop, so a blocklist isn't needed for correctness.
- **No sentinel.** No-decoy is simply an empty `GATE_BASE`.

`GATE_BASE` from `.env` is sanitized by the gate (`normalizeBase`): empty or whitespace → `""` (no decoy). But Caddy reads the raw value, so a garbage hand-edit breaks every route until setup is re-run — change the entrance only through setup.

---

## 6. The honest limit — active probing

The decoy hides the install from **passive** scanners. It does not hide it from someone probing *this* box: `/<guess>/login` returns the login page (200, CSP-hash) while a wrong guess returns the blank 404 — so the word can be brute-forced. Path probes hit the decoy (a plain 404) and are **not** rate-limited (only the login *POST* is; a bare server doesn't throttle 404s, and throttling would itself be a tell). So the word's **entropy** is the wall — a short or dictionary word is weak. The strong **generated default (~46 bits)** is the mitigation; we do **not** force a minimum length on a user who types their own (their choice), and a paranoid user types a longer one. Real security stays the password + encryption (SECURITY.md).

---

## 7. Setup — decoy on by default (shows a suggestion; Enter accepts it)

```
Hidden entrance (recommended) — hides your server from scanners.
Your login moves to a secret path; anyone who does not know it just sees a blank page.
It is not written down anywhere for you, so pick something you can remember.

  Suggested:  bakolus-tinaraf
  Your URL:   https://<host>/bakolus-tinaraf

  [Enter]  use this one
  r        another suggestion
  1        one short word instead (weaker — hides you from scanners,
           but a determined attacker could find it)
  own      type your own
  off      no hidden entrance (only if you reach the box over a tunnel/VPN)
```

- The suggestion is a **real generated word shown up front**, so Enter accepts exactly what you see; `r` rerolls. There is **no "3 words" tier** — 2 words is already centuries-strong, so it would be pointless overkill; the paranoid type a longer `own`.
- `own` → a second prompt; validated. Re-run shows the current word (Enter keeps it); `off` turns it off. At the end setup prints the entrance URL and says: remember it — it isn't saved for you anywhere (if lost, recover it via server access / a re-run).
- The Guacamole entering page redirects to `/` (the desktop is always at `/`), so its bytes — and the CSP script-hash — are **unchanged** in both modes.

---

## 8. What was built and verified

**Built:** `packages/shared/src/prefix.ts` (`validateWord`, `normalizeBase`, `isDecoy`, + the CV `suggestPrefix`); the gate (base-relative routing + `sendDecoy`; `GATE_BASE`); `infra/caddy/Caddyfile` (env-driven path list, `header -Server`/`-Via`, HSTS); `docker-compose.yml` (`GATE_BASE`); `cli` setup (the Enter/`r`/`1`/`own`/`off` menu). No wordlist. Tests: `test/prefix.test.mjs` + `test/decoy.test.mjs`, part of the green `npm test` suite.

**Verified** on the real `caddy:2.11.4` + the real gate + a stub streamer (the streamer is untouched by this feature, so the stub faithfully exercises the routing), curl and a real browser:

- **No decoy:** `/` → `/login` (URL and form action are `/login`); logging in lands on the desktop at `/`; `/panel` works; a stranger with no session → `/login`; an unknown path is a plain 404 (not the blank decoy).
- **Decoy:** `/`, `/login`, `/panel`, `/random`, `/health` all return the **identical blank 404**; `/<word>` → `/<word>/login`; the login page (200) carries the CSP-hash only under the secret word; logging in reaches the desktop at `/`; `/<word>/panel` works; wrong password → generic 401; the login POST is still rate-limited.
- **Setup menu:** piped runs of every path (accept generated / reroll / one-word / own / off) write the expected `GATE_BASE` and `SITE_URL`.

Lock / Restart / Change-password *outcomes* need ops (unchanged, and prefix-agnostic); those were checked for correct routing, not their end effect.

---

## 9. Roadmap (deliberately not in the MVP)

- A **memorable real-word** generator (standard vetted wordlist) + proper paranoia levels — so the word is easy to remember without writing it down.
- **Manage the entrance from the panel** (view / change / turn off; re-show the URL) — today it is fixed at setup and recovery needs server access.
- Rethink reaching the panel **from the desktop** (a link the logged-in user can click, instead of typing `<entrance>/panel`).
