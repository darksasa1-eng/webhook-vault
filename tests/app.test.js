import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.js";
import { Store } from "../server/store.js";

const key = "test-admin-access-key-with-more-than-24-characters";
const headers = { authorization: `Bearer ${key}` };
async function setup(t, options = {}) {
  const app = await createApp({
    adminKey: key,
    signingSecret: "test-signing-key",
    serveUi: false,
    ...options,
  });
  t.after(() => app.close());
  return app;
}
async function inbox(app) {
  return (
    await app.inject({
      method: "POST",
      url: "/api/inboxes",
      headers,
      payload: { name: "Test inbox" },
    })
  ).json();
}
async function capture(
  app,
  box,
  payload = {
    type: "test.created",
    password: "private-password",
    nested: { api_key: "private-api-key" },
  },
  extra = {},
) {
  return app.inject({
    method: "POST",
    url: box.path,
    headers: { "content-type": "application/json", ...extra },
    payload: JSON.stringify(payload),
  });
}

test("requires a strong admin key outside demo mode", async () =>
  assert.rejects(
    createApp({ adminKey: "short", serveUi: false }),
    /24 characters/,
  ));
test("public health and configuration do not reveal secrets", async (t) => {
  const app = await setup(t);
  assert.equal((await app.inject("/health")).statusCode, 200);
  assert.ok(!(await app.inject("/api/config")).body.includes(key));
});
for (const path of [
  "/api/inboxes",
  "/api/events",
  "/api/events/unknown",
  "/api/events/unknown/export",
  "/%61pi/events",
  "/api%2fevents",
  "/api//events",
  "/api/../api/events",
]) {
  test(`rejects unauthenticated data access at ${path}`, async (t) => {
    const app = await setup(t);
    const response = await app.inject(path);
    assert.ok([401, 404].includes(response.statusCode));
    assert.ok(!response.body.includes("inboxes"));
  });
}
test("does not authorize with a query parameter token", async (t) => {
  const app = await setup(t);
  assert.equal((await app.inject(`/api/inboxes?token=${key}`)).statusCode, 401);
});
test("creates a private inbox endpoint", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  assert.match(box.path, /^\/hooks\//);
  assert.equal(box.token, undefined);
  assert.equal(box.name, "Test inbox");
});
test("rejects empty inbox names", async (t) => {
  const app = await setup(t);
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/inboxes",
        headers,
        payload: { name: " " },
      })
    ).statusCode,
    400,
  );
});
test("caps inbox count", async (t) => {
  const app = await setup(t);
  for (let i = 0; i < 20; i++) app.vault.createInbox(`Inbox ${i}`);
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/inboxes",
        headers,
        payload: { name: "Extra" },
      })
    ).statusCode,
    400,
  );
});
test("captures a request and never persists known secret fields", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const response = await capture(app, box, undefined, {
    authorization: "Bearer private-auth",
    cookie: "session=private-cookie",
  });
  assert.equal(response.statusCode, 202);
  const event = app.vault.event(response.json().id);
  const stored = JSON.stringify(event);
  for (const secret of [
    "private-password",
    "private-api-key",
    "private-auth",
    "private-cookie",
    box.path,
  ])
    assert.ok(!stored.includes(secret));
  assert.equal(event.body.password, "[REDACTED]");
});
test("captures malformed JSON without retaining its raw text", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const response = await app.inject({
    method: "POST",
    url: box.path,
    headers: { "content-type": "application/json" },
    payload: "private-broken-json",
  });
  assert.equal(response.statusCode, 202);
  assert.equal(app.vault.event(response.json().id).format, "invalid");
});
test("captures query parameters with secret redaction", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const response = await app.inject(box.path + "?token=private&mode=test");
  const event = app.vault.event(response.json().id);
  assert.deepEqual(event.query, { token: "[REDACTED]", mode: "test" });
});
test("rejects incorrect capture capabilities", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  assert.equal((await app.inject(box.path + "wrong")).statusCode, 404);
});
test("rotating a capture capability invalidates its previous URL", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const response = await app.inject({
    method: "POST",
    url: `/api/inboxes/${box.id}/rotate`,
    headers,
    payload: {},
  });
  assert.equal(response.statusCode, 200);
  assert.equal((await capture(app, box)).statusCode, 404);
  assert.equal((await capture(app, response.json())).statusCode, 202);
});
test("checks HMAC using the original raw bytes", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const payload = { type: "signed.event", secret: "private" };
  const signature =
    "sha256=" +
    createHmac("sha256", "test-signing-key")
      .update(JSON.stringify(payload))
      .digest("hex");
  const response = await capture(app, box, payload, {
    "x-webhook-signature": signature,
  });
  assert.equal(response.json().signature, "valid");
  assert.equal(app.vault.event(response.json().id).body.secret, "[REDACTED]");
});
test("records invalid signatures without calling them trusted", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const response = await capture(app, box, undefined, {
    "x-webhook-signature": "invalid",
  });
  assert.equal(response.statusCode, 202);
  assert.equal(response.json().signature, "invalid");
});
test("rejects body sizes above 256 KiB", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const response = await app.inject({
    method: "POST",
    url: box.path,
    headers: { "content-type": "text/plain" },
    payload: "x".repeat(262145),
  });
  assert.equal(response.statusCode, 413);
});
test("filters events without SQL interpolation", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  await capture(app, box);
  const response = await app.inject({
    url: "/api/events?query=' OR 1=1",
    headers,
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().total, 0);
});
test("validates pagination and signature filters", async (t) => {
  const app = await setup(t);
  for (const query of [
    "limit=0",
    "limit=-1",
    "offset=bad",
    "limit=201",
    "signature=unknown",
  ])
    assert.equal(
      (await app.inject({ url: "/api/events?" + query, headers })).statusCode,
      400,
    );
});
test("exports only the stored redacted event", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const event = (await capture(app, box)).json();
  const response = await app.inject({
    url: `/api/events/${event.id}/export`,
    headers,
  });
  assert.equal(response.json().redacted, true);
  assert.ok(!response.body.includes("private-password"));
  assert.match(response.headers["content-disposition"], /attachment/);
});
test("requires explicit replay approval", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const event = (await capture(app, box)).json();
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: `/api/events/${event.id}/replay`,
        headers,
        payload: { target: "http://127.0.0.1:4000" },
      })
    ).statusCode,
    400,
  );
});
test("rejects replay to public destinations", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  const event = (await capture(app, box)).json();
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: `/api/events/${event.id}/replay`,
        headers,
        payload: { target: "http://example.com", confirm: true },
      })
    ).statusCode,
    400,
  );
});
test("replay route forwards only stored redacted JSON", async (t) => {
  let replayed;
  const app = await setup(t, {
    replay: async (target, body) => {
      replayed = body;
      return { status: 204, latencyMs: 2, responseBytes: 0 };
    },
  });
  const box = await inbox(app);
  const event = (await capture(app, box)).json();
  const response = await app.inject({
    method: "POST",
    url: `/api/events/${event.id}/replay`,
    headers,
    payload: { target: "http://127.0.0.1:4000", confirm: true },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(replayed.password, "[REDACTED]");
  assert.equal(app.vault.event(event.id).replays.length, 1);
});
test("requires explicit confirmation before clearing events", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  await capture(app, box);
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/events/clear",
        headers,
        payload: {},
      })
    ).statusCode,
    400,
  );
  assert.equal(app.vault.stats().total, 1);
});
test("deleting an inbox cascades to its events", async (t) => {
  const app = await setup(t);
  const box = await inbox(app);
  await capture(app, box);
  await app.inject({
    method: "DELETE",
    url: `/api/inboxes/${box.id}`,
    headers,
  });
  assert.equal(app.vault.stats().total, 0);
});
test("demo exposes only synthetic events and hides capture tokens", async (t) => {
  const app = await setup(t, { demo: true });
  const boxes = (await app.inject("/api/inboxes")).json().inboxes;
  assert.equal(boxes.length, 3);
  assert.equal(boxes[0].path, null);
  assert.equal(boxes[0].token, undefined);
  const data = (await app.inject("/api/events")).json();
  assert.equal(data.events.length, 5);
  assert.equal(app.vault.event(data.events[0].id).synthetic, true);
});
test("demo blocks capture, replay, deletion, and inbox creation", async (t) => {
  const app = await setup(t, { demo: true });
  const box = app.vault.inboxes()[0];
  for (const [method, url] of [
    ["POST", "/api/inboxes"],
    ["DELETE", `/api/inboxes/${box.id}`],
    ["POST", "/api/events/unknown/replay"],
    ["POST", `/hooks/${box.id}/${box.token}`],
  ])
    assert.equal(
      (await app.inject({ method, url, payload: {} })).statusCode,
      403,
    );
});
test("demo event creation ignores custom submitted payloads", async (t) => {
  const app = await setup(t, { demo: true });
  const response = await app.inject({
    method: "POST",
    url: "/api/demo",
    payload: { secret: "do-not-capture" },
  });
  assert.equal(response.statusCode, 200);
  assert.ok(!response.body.includes("do-not-capture"));
});
test("security headers do not prevent preview embedding", async (t) => {
  const app = await setup(t);
  const response = await app.inject("/health");
  assert.equal(response.headers["x-frame-options"], undefined);
  assert.match(
    response.headers["content-security-policy"],
    /object-src 'none'/,
  );
  assert.equal(response.headers["cache-control"], "no-store");
});
test("store enforces event count retention", () => {
  const store = new Store(":memory:", { maxEvents: 2 });
  try {
    const box = store.createInbox("Retention");
    for (let i = 0; i < 3; i++)
      store.addEvent(box.id, {
        method: "POST",
        label: String(i),
        signature: "unconfigured",
        size: 1,
      });
    assert.equal(store.stats().total, 2);
  } finally {
    store.close();
  }
});
test("store expires old events on reads", () => {
  const store = new Store();
  try {
    const box = store.createInbox("Retention");
    const event = store.addEvent(box.id, {
      method: "POST",
      label: "old",
      signature: "unconfigured",
      size: 1,
    });
    store.db
      .prepare("UPDATE events SET created_at = ? WHERE id = ?")
      .run("2000-01-01T00:00:00.000Z", event.id);
    assert.equal(store.stats().total, 0);
  } finally {
    store.close();
  }
});
test("SQLite persistence uses private database permissions", () => {
  const directory = mkdtempSync(join(tmpdir(), "webhook-vault-"));
  const path = join(directory, "vault.sqlite");
  const store = new Store(path);
  const box = store.createInbox("Persistent");
  store.close();
  const reopened = new Store(path);
  try {
    assert.equal(reopened.inbox(box.id).name, "Persistent");
    assert.equal(statSync(path).mode & 0o777, 0o600);
  } finally {
    reopened.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
