// Login rate-limiting (brute-force defense for alpha). In-memory, per client IP.
//
// Simple and predictable: each IP gets a small burst of tries, then must wait. Every
// attempt spends a token UP FRONT (before the slow password hash runs); wrong guesses
// additionally count toward a hard lockout. Successful logins clear the IP's record.
//
// Why spend the token up front (tryConsume, not a passive "check"): the password check
// (scrypt, both slots) takes ~250ms, and many login requests can be in flight at once. If
// we only *checked* the bucket here and spent the token *after* hashing, a burst of
// concurrent requests would all pass the check before any of them recorded a failure —
// sailing past the burst limit and piling scrypt work on the gate. Consuming
// synchronously, before any await, makes the limit hold under concurrency: only BURST
// attempts can be in flight
// before the bucket is empty.
//
// This lives in the gate (the only web-facing process). It is a DoS/hygiene control,
// not the core secret boundary — that is ops. Memory only: a restart forgives everyone,
// which is acceptable for alpha and avoids writing attempt logs to disk.

interface Bucket {
  /** Remaining tries right now. */
  tokens: number;
  /** Last time we refilled, epoch ms. */
  lastRefill: number;
  /** Consecutive failures (drives the hard lockout). */
  fails: number;
  /** If set, blocked until this epoch ms. */
  blockedUntil: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  /** Seconds to wait, when not allowed. */
  readonly retryAfter: number;
}

const BURST = 5; // tries available when fresh
const REFILL_SECONDS = 30; // one token back every 30s
const LOCKOUT_AFTER = 15; // consecutive fails → hard lockout
const LOCKOUT_SECONDS = 900; // 15 min
const MAX_BUCKETS = 10_000; // cap memory; evict oldest if exceeded

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  /**
   * Atomically decide whether `ip` may attempt a login now AND spend a token if so.
   * Call this once per attempt, before doing any (slow, async) password work. Because it
   * is synchronous and consumes here, concurrent requests can't all slip through: after
   * BURST calls the bucket is empty and further calls are refused until it refills.
   */
  tryConsume(ip: string, now = Date.now()): RateLimitDecision {
    const b = this.get(ip, now);
    if (b.blockedUntil > now) {
      return { allowed: false, retryAfter: Math.ceil((b.blockedUntil - now) / 1000) };
    }
    this.refill(b, now);
    if (b.tokens < 1) return { allowed: false, retryAfter: REFILL_SECONDS };
    b.tokens -= 1;
    return { allowed: true, retryAfter: 0 };
  }

  /** Record that a consumed attempt was WRONG. The token was already spent by
   *  tryConsume; here we only count the failure toward the hard lockout. */
  penalize(ip: string, now = Date.now()): void {
    const b = this.get(ip, now);
    b.fails += 1;
    if (b.fails >= LOCKOUT_AFTER) {
      b.blockedUntil = now + LOCKOUT_SECONDS * 1000;
      b.fails = 0;
    }
  }

  /** Record a success: forgive the IP entirely. */
  succeed(ip: string): void {
    this.buckets.delete(ip);
  }

  private get(ip: string, now: number): Bucket {
    let b = this.buckets.get(ip);
    if (!b) {
      if (this.buckets.size >= MAX_BUCKETS) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
      b = { tokens: BURST, lastRefill: now, fails: 0, blockedUntil: 0 };
      this.buckets.set(ip, b);
    }
    return b;
  }

  private refill(b: Bucket, now: number): void {
    const elapsed = (now - b.lastRefill) / 1000;
    const gained = Math.floor(elapsed / REFILL_SECONDS);
    if (gained > 0) {
      b.tokens = Math.min(BURST, b.tokens + gained);
      b.lastRefill = now;
    }
  }
}
