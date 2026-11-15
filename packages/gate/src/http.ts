// Tiny HTTP helpers over node:http. No web framework (every dependency is attack
// surface); the standard library is enough for a handful of routes.

import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { GUAC_STORAGE_FIX_JS } from "./pages.js";

// The ONE script the gate ever serves (the localStorage healer on enteringPage).
// Allowing it by hash keeps the CSP strict: nothing else can run, not even if an
// attacker could inject markup. Computed from the source, so it can't drift.
const FIX_SCRIPT_HASH = createHash("sha256").update(GUAC_STORAGE_FIX_JS, "utf8").digest("base64");

/** Read a request body up to a hard cap (defends against huge-body memory abuse). */
export async function readBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Parse an application/x-www-form-urlencoded body into a map. */
export function parseForm(body: string): Map<string, string> {
  const out = new Map<string, string>();
  const params = new URLSearchParams(body);
  for (const [k, v] of params) out.set(k, v);
  return out;
}

/** Parse the Cookie header into a map. */
export function parseCookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (!k) continue;
    try {
      out.set(k, decodeURIComponent(v));
    } catch {
      // Malformed %-escape: ignore this cookie (as if it weren't sent). A bad session
      // cookie then simply fails to match, instead of throwing a 500 / the decoy.
    }
  }
  return out;
}

/** Is the original client request over HTTPS? Behind Caddy, X-Forwarded-Proto says so. */
export function isHttps(req: IncomingMessage): boolean {
  const xfp = header(req, "x-forwarded-proto");
  return xfp?.split(",")[0]?.trim() === "https";
}

/** The client IP as seen by Caddy. Caddy appends the real client to X-Forwarded-For,
 *  so the LAST entry is the one Caddy observed. Falls back to the socket address. */
export function clientIp(req: IncomingMessage): string {
  const xff = header(req, "x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return last;
  }
  return req.socket.remoteAddress ?? "unknown";
}

export function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Security headers set on every gate page. The streamer gets its own via Caddy. */
export function securityHeaders(res: ServerResponse): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
  // Gate pages are self-contained: only our own inline styles, no external anything.
  // script-src allows exactly one hash: the enteringPage localStorage healer.
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; " +
      `base-uri 'none'; frame-ancestors 'none'; connect-src 'self'; script-src 'sha256-${FIX_SCRIPT_HASH}'`,
  );
}

export function sendHtml(res: ServerResponse, status: number, html: string): void {
  securityHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
}

export function sendJson(res: ServerResponse, status: number, value: unknown): void {
  securityHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(value));
}

export function redirect(res: ServerResponse, location: string): void {
  securityHeaders(res);
  res.statusCode = 303; // See Other: turns a POST into a GET on the target
  res.setHeader("Location", location);
  res.end();
}

export function sendStatus(res: ServerResponse, status: number, text = ""): void {
  securityHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end(text);
}

/** The decoy response: a bare, boring 404 with an empty body and NONE of the gate's
 *  security headers — above all no CSP (its pinned script-hash is the fingerprint we are
 *  hiding), and no Content-Type. Caddy then strips Server + Via and adds HSTS globally
 *  (see infra/caddy/Caddyfile), leaving a response that matches a freshly installed web server
 *  with nothing on it. Used in decoy mode for every unauthenticated/unknown request. See
 *  docs/design/decoy-front.md §4 for the header-for-header comparison. */
export function sendDecoy(res: ServerResponse): void {
  res.statusCode = 404;
  res.setHeader("Content-Length", "0"); // deterministic; matches a stock server's empty 404
  res.end();
}
