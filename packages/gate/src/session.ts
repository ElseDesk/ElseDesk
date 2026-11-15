// The session: one opaque token, held in the gate's memory. No signing, no expiry.
//
// A login mints a fresh random token and makes it THE current session — which
// instantly invalidates any previous one (only one session is ever active). The
// session ends on Sign out or Lock (the gate clears it), on browser close (the
// cookie has no Max-Age), or on a gate restart (memory is gone). There is no idle
// timer and no absolute cap: nothing to expire, nothing to refresh.
//
// The cookie value IS the token (opaque, high-entropy). It carries nothing about the
// login — so it cannot reveal whether the access or the duress password was used.
// We store the raw token in memory and compare in constant time; no HMAC and no hash
// are needed (a memory read would already expose everything anyway).

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { ServerResponse } from "node:http";

const COOKIE_NAME = "sid"; // neutral name (stealth: no product hint)
const TOKEN_BYTES = 32; // 256 bits of randomness

/** How long the gate waits for ops to confirm a login before it falls back to the plain
 *  desktop state. A safety bound only: ops normally stamps the login within ~1 s — this
 *  just stops the interstitial hanging forever if a login is abandoned or ops never acks. */
const PENDING_MS = 120_000;

/** Holds the single active session token, in memory only, plus the id of a login we are
 *  still waiting for ops to confirm. */
export class SessionStore {
  private current: Buffer | null = null;
  private pendingId: string | null = null;
  private pendingUntil = 0;

  /** Start a new session for a login: mint a token, make it the only valid one, and
   *  remember `loginId` (the mailbox id of the login command the gate just dropped) as
   *  pending — so the interstitial and the streamer auth wait until ops confirms IT has
   *  handled this specific login (status.lastLogin === loginId) instead of trusting a
   *  stale "running" left by the previous desktop. */
  issue(loginId: string): string {
    this.current = randomBytes(TOKEN_BYTES);
    this.pendingId = loginId;
    this.pendingUntil = Date.now() + PENDING_MS;
    return this.current.toString("base64url");
  }

  /** True only if the cookie matches the current session token (constant-time). */
  verify(cookieValue: string | undefined): boolean {
    if (!this.current || !cookieValue) return false;
    let incoming: Buffer;
    try {
      incoming = Buffer.from(cookieValue, "base64url");
    } catch {
      return false;
    }
    return incoming.length === this.current.length && timingSafeEqual(incoming, this.current);
  }

  /** The login the gate is still waiting for ops to confirm, or null if none is pending
   *  (already confirmed, expired, or no login this session). */
  pendingLogin(): string | null {
    if (this.pendingId === null || Date.now() > this.pendingUntil) return null;
    return this.pendingId;
  }

  /** Ops has confirmed the pending login (its desktop is the one now running) — stop
   *  gating on it, so later reads and an ops restart use the plain running state. */
  confirmLogin(): void {
    this.pendingId = null;
  }

  /** End the session (Sign out / Lock). Every request is unauthenticated afterwards. */
  clear(): void {
    this.current = null;
    this.pendingId = null;
  }
}

export const sessionCookieName = COOKIE_NAME;

/** Build + append one Set-Cookie header. Every gate cookie shares the same attributes:
 *  HttpOnly (no script access), SameSite=Lax, Path=/, and Secure when the client came
 *  over HTTPS. `maxAgeSeconds` 0 deletes the cookie; omitted = a browser-session cookie. */
function setCookie(
  res: ServerResponse,
  name: string,
  value: string,
  https: boolean,
  maxAgeSeconds?: number,
): void {
  const attrs = [`${name}=${value}`, "HttpOnly", "SameSite=Lax", "Path=/"];
  if (maxAgeSeconds !== undefined) attrs.push(`Max-Age=${maxAgeSeconds}`);
  if (https) attrs.push("Secure");
  appendCookie(res, attrs.join("; "));
}

/** Set the session cookie. No Max-Age → a browser-session cookie (drops on browser
 *  close; some browsers restore it via "continue where you left off", but the gate's
 *  in-memory token is the real gate). */
export function setSessionCookie(res: ServerResponse, token: string, https: boolean): void {
  setCookie(res, COOKIE_NAME, token, https);
}

/** Clear the session cookie in the browser. */
export function clearSessionCookie(res: ServerResponse, https: boolean): void {
  setCookie(res, COOKIE_NAME, "", https, 0);
}

function appendCookie(res: ServerResponse, cookie: string): void {
  const existing = res.getHeader("Set-Cookie");
  if (Array.isArray(existing)) res.setHeader("Set-Cookie", [...existing, cookie]);
  else if (typeof existing === "string") res.setHeader("Set-Cookie", [existing, cookie]);
  else res.setHeader("Set-Cookie", cookie);
}
