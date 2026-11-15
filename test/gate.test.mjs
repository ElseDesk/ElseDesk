// Tests for the gate's session store and rate limiter. Run against compiled dist.
import { test } from "node:test";
import assert from "node:assert/strict";

import { SessionStore } from "../packages/gate/dist/session.js";
import { RateLimiter } from "../packages/gate/dist/ratelimit.js";
import { parseCookies } from "../packages/gate/dist/http.js";

test("session store: issue → verify, garbage rejected, clear ends it", () => {
  const s = new SessionStore();
  // Nothing issued yet → nothing verifies.
  assert.equal(s.verify("anything"), false);
  assert.equal(s.verify(undefined), false);

  const token = s.issue();
  assert.equal(s.verify(token), true);
  // A wrong / tampered value is rejected.
  assert.equal(s.verify(token.slice(0, -2) + "xy"), false);
  assert.equal(s.verify("not-a-token"), false);

  // Sign out / Lock clears it.
  s.clear();
  assert.equal(s.verify(token), false);
});

test("session store: one active session (a new login supersedes the old)", () => {
  const s = new SessionStore();
  const first = s.issue();
  const second = s.issue(); // second login
  assert.equal(s.verify(second), true, "the newest token works");
  assert.equal(s.verify(first), false, "the previous token is invalidated");
});

test("session token carries no auth type (access and duress look identical)", () => {
  // The cookie is an opaque random value — it encodes nothing about the login,
  // so it cannot reveal whether the access or the duress password was used.
  const s = new SessionStore();
  const token = s.issue();
  assert.match(token, /^[A-Za-z0-9_-]+$/, "opaque base64url, no embedded fields");
});

test("rate limiter: burst then throttle, success clears", () => {
  const rl = new RateLimiter();
  const ip = "1.2.3.4";
  // Fresh IP: the burst of 5 is allowed, each attempt spending a token.
  for (let i = 0; i < 5; i++) assert.equal(rl.tryConsume(ip).allowed, true);
  // The 6th in the same burst is throttled.
  const d = rl.tryConsume(ip);
  assert.equal(d.allowed, false, "throttled after burst is spent");
  assert.ok(d.retryAfter > 0);
  // A success forgives the IP.
  rl.succeed(ip);
  assert.equal(rl.tryConsume(ip).allowed, true);
});

test("rate limiter: tryConsume bounds concurrent attempts (no check-then-consume gap)", () => {
  // Regression guard: a passive check that did not consume let a burst of concurrent
  // requests all pass before any failure registered, sailing past the burst limit.
  // tryConsume spends a token up front, so only BURST may ever proceed at once.
  const rl = new RateLimiter();
  const ip = "5.5.5.5";
  let allowed = 0;
  for (let i = 0; i < 100; i++) if (rl.tryConsume(ip).allowed) allowed++;
  assert.equal(allowed, 5, "only the burst of 5 proceeds; the other 95 are refused up front");
});

test("rate limiter: hard lockout after many failures", () => {
  const rl = new RateLimiter();
  const ip = "9.9.9.9";
  for (let i = 0; i < 15; i++) rl.penalize(ip);
  const d = rl.tryConsume(ip);
  assert.equal(d.allowed, false);
  assert.ok(d.retryAfter > 60, "lockout is a long wait, not just the refill window");
});

test("rate limiter: independent per IP", () => {
  const rl = new RateLimiter();
  for (let i = 0; i < 5; i++) rl.tryConsume("a"); // burn a's burst
  assert.equal(rl.tryConsume("a").allowed, false);
  assert.equal(rl.tryConsume("b").allowed, true, "other IPs unaffected");
});

test("parseCookies: a malformed cookie is dropped, never throws (bad cookie ≠ 500)", () => {
  // Regression guard: decodeURIComponent("%zz") throws. Before the fix that bubbled out of
  // hasSession into a 500 (or the decoy). Now the bad cookie is simply ignored, so a stray
  // session cookie just fails to match instead of crashing the request.
  const bad = parseCookies("sid=%zz");
  assert.equal(bad.get("sid"), undefined, "a malformed value yields no entry");

  // The skip is per-entry: one bad cookie must not drop the others in the same header.
  const mixed = parseCookies("a=%zz; sid=Ab_9-xYz");
  assert.equal(mixed.get("a"), undefined);
  assert.equal(mixed.get("sid"), "Ab_9-xYz", "a valid cookie alongside a bad one still parses");

  // Well-formed percent-encoding still decodes as before.
  assert.equal(parseCookies("sid=abc%2Ddef").get("sid"), "abc-def");
});
