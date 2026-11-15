// Opening the login page races the front door.
//
// After a stack reset/restart (resetRealInstall, restart, or a fresh up), the front door (Caddy,
// and the gate behind it) needs a moment before it serves. We wait for readiness by watching the
// screen (the desktop appearing), not the door — so a navigation can still beat the door coming up
// and fail transiently: a raw net error (SSL over real HTTPS, or REFUSED/RESET while the listener
// binds), or — when the whole gate is down after a full restart — Chrome's own error page
// interrupting the navigation. Seen on a real VPS (first spec after a bootstrap, ~600 ms) and
// locally on selkies (the post-restart bounce check).
//
// The two navigations that can race it: LoginPage.open (the first nav of every journey) and
// LoginPage.expectBounced (the "locked box bounces to login" check, which runs right after a
// stack restart in recovery).
//
// The fix is a NARROW retry on that navigation (chosen over a readiness gate, option B in the
// race notes). It retries ONLY these transient transport throws, and ONLY for a short bound.
// Anything else — a 4xx/5xx page, wrong content, a persistent TLS misconfig — is not a transport
// throw, so it either surfaces at once or falls through after the short bound. So the retry
// cannot mask a real break or paper over genuine slowness; it only rides out the front door's
// first few seconds.

import { type Page, type Response } from "@playwright/test";

// Symptoms that just mean "the front door hasn't finished coming up yet": a raw net error, or
// (when the gate is fully down after a restart) Chrome's error page interrupting the nav
// ("… interrupted by another navigation to chrome-error://…").
const TRANSIENT =
  /net::ERR_(SSL_PROTOCOL_ERROR|CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE)|chrome-error:\/\//;
const BOUND_MS = 10_000; // a few seconds of front-door startup — NOT the whole test timeout (300s)
const GAP_MS = 300; // wait between tries

/** page.goto, but tolerant of the front door still coming up right after a stack reset. Retries
 *  ONLY transient transport errors, ONLY until BOUND_MS — every other failure is surfaced. */
export async function gotoThroughFrontDoor(
  page: Page,
  url: string,
  opts?: Parameters<Page["goto"]>[1],
): Promise<Response | null> {
  const deadline = Date.now() + BOUND_MS;
  for (;;) {
    try {
      return await page.goto(url, opts);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (TRANSIENT.test(msg) && Date.now() < deadline) {
        await page.waitForTimeout(GAP_MS);
        continue;
      }
      throw e; // not transient, or past the short bound → this is a real failure, surface it
    }
  }
}
