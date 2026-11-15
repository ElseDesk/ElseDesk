// Server-level tests for the two entrance modes:
//   no decoy (base "")        -> gate at the root (/login, /panel); strangers -> /login.
//   decoy   (base "/<word>")  -> gate under the word; strangers -> one blank 404.
// They start the real gate on an ephemeral port and speak HTTP to it. Run against dist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startServer } from "../packages/gate/dist/server.js";
import {
  makeCredentials,
  saveCredentials,
  writeJsonAtomic,
} from "../packages/shared/dist/index.js";

/** Start a gate with a throwaway state+mailbox. `base` "" = no decoy, "/word" = decoy. */
async function startGate({ base = "", state = "locked" } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "elsedesk-decoy-"));
  await mkdir(join(dir, "state"), { recursive: true });
  await mkdir(join(dir, "mailbox", "cmd"), { recursive: true });
  await mkdir(join(dir, "mailbox", "result"), { recursive: true });
  await saveCredentials(
    join(dir, "state", "creds.json"),
    await makeCredentials("access-pw", "duress-pw"),
  );
  await writeJsonAtomic(join(dir, "mailbox", "status.json"), {
    state,
    updatedAt: Date.now(),
    bootId: "t",
    lastLogin: null,
    diskFreeBytes: null,
    diskTotalBytes: null,
    uptimeSeconds: 0,
    imageBuiltAt: null,
    streamer: "guacamole",
  });
  const config = {
    port: 0,
    mailboxDir: join(dir, "mailbox"),
    credsFile: join(dir, "state", "creds.json"),
    streamer: "guacamole",
    base,
    decoy: base !== "",
  };
  const server = startServer(config);
  if (!server.listening) await once(server, "listening");
  const origin = `http://localhost:${server.address().port}`;
  return {
    origin,
    base,
    dir,
    close: async () => {
      await new Promise((r) => server.close(r));
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/** Simulate ops confirming the just-dropped login: read its command id from the mailbox
 *  and publish a running status stamped with it, so the gate's pending-login gate opens. */
async function stampLoginRunning(dir) {
  const files = await readdir(join(dir, "mailbox", "cmd"));
  const id = files.find((f) => f.endsWith(".json"))?.replace(/\.json$/, "");
  await writeJsonAtomic(join(dir, "mailbox", "status.json"), {
    state: "running",
    updatedAt: Date.now(),
    bootId: "t",
    lastLogin: id,
    diskFreeBytes: null,
    diskTotalBytes: null,
    uptimeSeconds: 0,
    imageBuiltAt: null,
    streamer: "guacamole",
  });
}

const get = (origin, path, headers = {}) =>
  fetch(origin + path, { method: "GET", redirect: "manual", headers });

const post = (origin, path, body, headers = {}) =>
  fetch(origin + path, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body,
  });

/** The boring decoy: 404, empty body, no Location, no CSP, no Set-Cookie, no Content-Type. */
async function isDecoy(res) {
  const body = await res.text();
  return (
    res.status === 404 &&
    body === "" &&
    res.headers.get("location") === null &&
    res.headers.get("content-security-policy") === null &&
    res.headers.get("content-type") === null &&
    res.headers.getSetCookie().length === 0
  );
}

// ---- decoy mode ----

test("decoy: strangers get one identical blank 404 for /, /login, unknown paths, and auth", async () => {
  const g = await startGate({ base: "/reindeer-forest" });
  try {
    for (const path of ["/", "/login", "/favicon.ico", "/random", "/reindeer-forest/nope"]) {
      assert.ok(await isDecoy(await get(g.origin, path)), `${path} should be the decoy`);
    }
    // The forward-auth endpoint with no session is the decoy Caddy relays.
    assert.ok(
      await isDecoy(await get(g.origin, "/reindeer-forest/auth")),
      "auth (no session) is the decoy",
    );
  } finally {
    await g.close();
  }
});

test("decoy: the bare entrance and login page live under the word", async () => {
  const g = await startGate({ base: "/reindeer-forest" });
  try {
    const entrance = await get(g.origin, "/reindeer-forest");
    assert.equal(entrance.status, 303);
    assert.equal(entrance.headers.get("location"), "/reindeer-forest/login");

    const login = await get(g.origin, "/reindeer-forest/login");
    assert.equal(login.status, 200);
    assert.match(login.headers.get("content-security-policy") ?? "", /script-src 'sha256-/);
    assert.match(
      await login.text(),
      /action="\/reindeer-forest\/login"/,
      "form posts under the word",
    );
  } finally {
    await g.close();
  }
});

test("decoy: login works under the word, mints a session, reaches the desktop + panel", async () => {
  const g = await startGate({ base: "/reindeer-forest", state: "running" });
  try {
    const res = await post(g.origin, "/reindeer-forest/login", "password=access-pw");
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/reindeer-forest/unlocking");
    const sid = res.headers
      .getSetCookie()
      .find((c) => c.startsWith("sid="))
      ?.split(";")[0];
    assert.ok(sid, "a session cookie is set");

    // Until ops stamps THIS login, the streamer auth waits (pending-login gate).
    assert.equal((await get(g.origin, "/reindeer-forest/auth", { cookie: sid })).status, 303);
    await stampLoginRunning(g.dir); // ops confirms our login's desktop is up
    assert.equal((await get(g.origin, "/reindeer-forest/auth", { cookie: sid })).status, 204);
    assert.equal((await get(g.origin, "/reindeer-forest/panel", { cookie: sid })).status, 200);
  } finally {
    await g.close();
  }
});

test("decoy: a wrong password gives a generic 401, no session", async () => {
  const g = await startGate({ base: "/reindeer-forest" });
  try {
    const res = await post(g.origin, "/reindeer-forest/login", "password=nope");
    assert.equal(res.status, 401);
    assert.match(await res.text(), /Wrong password/);
    assert.equal(res.headers.getSetCookie().length, 0);
  } finally {
    await g.close();
  }
});

test("decoy: the login POST is still rate-limited", async () => {
  const g = await startGate({ base: "/reindeer-forest" });
  try {
    let throttled = false;
    for (let i = 0; i < 6; i++) {
      const res = await post(g.origin, "/reindeer-forest/login", "password=nope", {
        "x-forwarded-for": "203.0.113.9",
      });
      if (res.status === 429) throttled = true;
      await res.text();
    }
    assert.ok(throttled, "burst of wrong logins is throttled (429)");
  } finally {
    await g.close();
  }
});

// ---- no decoy (base "") ----

test("no decoy: gate is at the root and strangers are sent to /login (not the blank page)", async () => {
  const g = await startGate({ base: "" });
  try {
    const auth = await get(g.origin, "/auth"); // forward-auth, no session
    assert.equal(auth.status, 303);
    assert.equal(auth.headers.get("location"), "/login");

    const login = await get(g.origin, "/login");
    assert.equal(login.status, 200);
    assert.match(login.headers.get("content-security-policy") ?? "", /script-src 'sha256-/);

    assert.equal((await get(g.origin, "/health")).status, 200);

    // An unknown gate path is the plain 404 (keeps security headers) — NOT the blank decoy.
    const unknown = await get(g.origin, "/nope");
    assert.equal(unknown.status, 404);
    assert.ok(unknown.headers.get("content-security-policy") !== null, "normal 404, not the decoy");
  } finally {
    await g.close();
  }
});

test("no decoy: login works at /login", async () => {
  const g = await startGate({ base: "", state: "running" });
  try {
    const res = await post(g.origin, "/login", "password=access-pw");
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/unlocking");
    const sid = res.headers
      .getSetCookie()
      .find((c) => c.startsWith("sid="))
      ?.split(";")[0];
    assert.ok(sid, "a session cookie is set");
    await stampLoginRunning(g.dir); // ops confirms our login's desktop is up
    assert.equal((await get(g.origin, "/auth", { cookie: sid })).status, 204);
  } finally {
    await g.close();
  }
});
