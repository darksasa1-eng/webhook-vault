import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import http from "node:http";
import {
  sameSecret,
  redact,
  parsePayload,
  verifySignature,
  replayTarget,
  replayRequest,
} from "../server/security.js";

for (const key of [
  "Authorization",
  "cookie",
  "password",
  "api_key",
  "accessToken",
  "client_secret",
  "x-webhook-signature",
  "customer_ssn",
  "credit_card",
]) {
  test(`redacts ${key}`, () =>
    assert.equal(redact({ [key]: "private" })[key], "[REDACTED]"));
}

test("redacts nested arrays without mutating the source", () => {
  const input = { items: [{ password: "private", amount: 100 }] };
  assert.equal(redact(input).items[0].password, "[REDACTED]");
  assert.equal(input.items[0].password, "private");
});
test("redacts bearer tokens inside ordinary text", () =>
  assert.equal(redact("Use Bearer test-secret"), "Use Bearer [REDACTED]"));
test("redacts embedded assignment secrets", () =>
  assert.equal(redact("token=private&safe=yes"), "token=[REDACTED]&safe=yes"));
test("caps recursive depth", () => {
  const value = {};
  let nested = value;
  for (let index = 0; index < 30; index++) {
    nested.child = {};
    nested = nested.child;
  }
  assert.ok(JSON.stringify(redact(value)).includes("[DEPTH LIMIT]"));
});
test("preserves useful nonsensitive JSON fields", () =>
  assert.deepEqual(redact({ count: 2, active: true, data: null }), {
    count: 2,
    active: true,
    data: null,
  }));
test("does not promise to remove unknown personal data", () =>
  assert.equal(
    redact({ email: "alex@example.com" }).email,
    "alex@example.com",
  ));
test("compares secrets without accepting different values", () => {
  assert.ok(sameSecret("key", "key"));
  assert.equal(sameSecret("key", "key2"), false);
  assert.equal(sameSecret(null, "key"), false);
});
test("parses and redacts JSON", () =>
  assert.equal(
    parsePayload(Buffer.from('{"token":"private"}'), "application/json").body
      .token,
    "[REDACTED]",
  ));
test("omits non-JSON payloads", () => {
  const result = parsePayload(Buffer.from("private text"), "text/plain");
  assert.equal(result.replayable, false);
  assert.ok(!JSON.stringify(result).includes("private text"));
});
test("omits malformed JSON", () =>
  assert.equal(
    parsePayload(Buffer.from("{bad"), "application/json").format,
    "invalid",
  ));
test("empty request is not replayable", () =>
  assert.equal(parsePayload(Buffer.alloc(0)).replayable, false));
test("validates HMAC against exact bytes", () => {
  const raw = Buffer.from('{"ready":true}');
  const signature =
    "sha256=" + createHmac("sha256", "key").update(raw).digest("hex");
  assert.equal(verifySignature(raw, signature, "key"), "valid");
  assert.equal(
    verifySignature(Buffer.from('{ "ready":true}'), signature, "key"),
    "invalid",
  );
});
test("distinguishes missing and unconfigured signatures", () => {
  assert.equal(verifySignature(Buffer.alloc(0), "", "key"), "missing");
  assert.equal(verifySignature(Buffer.alloc(0), "", ""), "unconfigured");
});
test("rejects malformed signature values", () =>
  assert.equal(
    verifySignature(Buffer.alloc(0), "sha256=bad", "key"),
    "invalid",
  ));
for (const url of [
  "https://example.com",
  "http://example.com",
  "http://169.254.169.254/latest",
  "http://192.168.1.1",
  "http://localhost.example.com",
  "file:///etc/passwd",
  "http://user:password@127.0.0.1/",
  "http://127.0.0.1/#fragment",
]) {
  test(`blocks replay destination ${url}`, () =>
    assert.throws(() => replayTarget(url)));
}
test("pins localhost to a numeric loopback address", () =>
  assert.deepEqual(replayTarget("http://localhost:4000/hooks?q=1"), {
    hostname: "127.0.0.1",
    port: "4000",
    path: "/hooks?q=1",
  }));
test("allows explicit IPv6 loopback", () =>
  assert.equal(replayTarget("http://[::1]:4000/").hostname, "::1"));
test("replay sends redacted JSON without captured credentials and does not follow redirects", async () => {
  const received = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      received.push({ path: request.url, headers: request.headers, body });
      response.writeHead(302, { location: "/unexpected" });
      response.end("redirect");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const result = await replayRequest(
      `http://127.0.0.1:${server.address().port}/target`,
      { token: "[REDACTED]" },
      "event-one",
    );
    assert.equal(result.status, 302);
    assert.equal(received.length, 1);
    assert.equal(received[0].headers.authorization, undefined);
    assert.equal(received[0].headers.cookie, undefined);
    assert.equal(received[0].headers["x-vault-replay"], "event-one");
    assert.deepEqual(JSON.parse(received[0].body), { token: "[REDACTED]" });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test("replay enforces an absolute timeout", async () => {
  const server = http.createServer(() => {});
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await assert.rejects(
      replayRequest(
        `http://127.0.0.1:${server.address().port}`,
        {},
        "event-one",
        40,
      ),
      /timed out/,
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
test("replay rejects oversized responses", async () => {
  const server = http.createServer((request, response) =>
    response.end("x".repeat(70000)),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await assert.rejects(
      replayRequest(
        `http://127.0.0.1:${server.address().port}`,
        {},
        "event-one",
      ),
      /64 KiB/,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
