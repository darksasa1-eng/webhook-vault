import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import staticFiles from "@fastify/static";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Store } from "./store.js";
import {
  sameSecret,
  redact,
  parsePayload,
  verifySignature,
  replayRequest,
} from "./security.js";
import { seedDemo, addDemoEvent } from "./demo.js";

function jsonBody(request) {
  let value;
  try {
    value = JSON.parse(request.body?.toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("A valid JSON object is required."), {
      statusCode: 400,
    });
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Object.assign(new Error("A JSON object is required."), {
      statusCode: 400,
    });
  return value;
}

function integer(value, fallback, maximum) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(String(value)) || Number(value) > maximum)
    throw Object.assign(new Error("Invalid pagination value."), {
      statusCode: 400,
    });
  return Number(value);
}

export async function createApp({
  database = ":memory:",
  adminKey,
  signingSecret = "",
  demo = false,
  serveUi = true,
  store = new Store(database),
  replay = replayRequest,
} = {}) {
  if (!demo && (typeof adminKey !== "string" || adminKey.length < 24)) {
    store.close();
    throw new Error("The admin key must contain at least 24 characters.");
  }
  const app = Fastify({
    logger: false,
    bodyLimit: 262144,
    trustProxy: false,
    requestTimeout: 10000,
  });
  app.decorate("vault", store);
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer" }, (request, body, done) =>
    done(null, body),
  );
  await app.register(rateLimit, { max: 240, timeWindow: "1 minute" });
  let demoSequence = 0;
  if (demo) seedDemo(store);
  app.addHook("onClose", async () => store.close());
  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("x-robots-tag", "noindex, nofollow");
    reply.header("cache-control", "no-store");
    reply.header(
      "content-security-policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; object-src 'none'",
    );
    return payload;
  });
  app.addHook("onRequest", async (request, reply) => {
    const path = request.routeOptions.url || request.url.split("?")[0];
    if (!path.startsWith("/api/") || path === "/api/config") return;
    if (demo) {
      if (
        request.method === "GET" ||
        (path === "/api/demo" && request.method === "POST")
      )
        return;
      return reply
        .code(403)
        .send({ error: "This action is disabled in the public demo." });
    }
    const token = request.headers.authorization?.startsWith("Bearer ")
      ? request.headers.authorization.slice(7)
      : "";
    if (!sameSecret(token, adminKey))
      return reply
        .code(401)
        .send({ error: "A valid admin access key is required." });
  });
  app.setErrorHandler((error, request, reply) => {
    const status =
      error.statusCode >= 400 && error.statusCode < 500
        ? error.statusCode
        : 500;
    const message =
      status === 413
        ? "Request exceeds the 256 KiB limit."
        : status === 429
          ? "Too many requests. Try again shortly."
          : status === 400
            ? "Invalid request. Check the input and limits."
            : status === 404
              ? "Not found."
              : "The request could not be completed.";
    reply.code(status).send({ error: message });
  });
  app.get("/health", async () => ({ ok: true }));
  app.get("/api/config", async () => ({
    demo,
    version: "0.1.0",
    maxEvents: 1000,
    retentionDays: 7,
  }));
  app.get("/api/inboxes", async () => ({
    inboxes: store.inboxes().map((inbox) => ({
      ...inbox,
      path: demo ? null : `/hooks/${inbox.id}/${inbox.token}`,
      token: undefined,
    })),
  }));
  app.post("/api/inboxes", async (request, reply) => {
    const body = jsonBody(request);
    if (
      typeof body.name !== "string" ||
      !body.name.trim() ||
      body.name.trim().length > 40
    )
      return reply
        .code(400)
        .send({ error: "Use an inbox name between 1 and 40 characters." });
    if (store.inboxes().length >= 20)
      return reply
        .code(400)
        .send({ error: "The 20-inbox limit has been reached." });
    const inbox = store.createInbox(body.name.trim());
    return reply.code(201).send({
      ...inbox,
      token: undefined,
      path: `/hooks/${inbox.id}/${inbox.token}`,
    });
  });
  app.delete("/api/inboxes/:id", async (request, reply) =>
    store.deleteInbox(request.params.id)
      ? { deleted: true }
      : reply.code(404).send({ error: "Inbox not found." }),
  );
  app.post("/api/inboxes/:id/rotate", async (request, reply) => {
    if (!store.inbox(request.params.id))
      return reply.code(404).send({ error: "Inbox not found." });
    const inbox = store.rotateToken(request.params.id);
    return { id: inbox.id, path: `/hooks/${inbox.id}/${inbox.token}` };
  });
  app.get("/api/events", async (request, reply) => {
    const { inbox = "", query = "", signature = "" } = request.query;
    if (
      [inbox, query, signature].some(
        (value) => typeof value !== "string" || value.length > 128,
      ) ||
      !["", "valid", "invalid", "missing", "unconfigured"].includes(signature)
    )
      return reply.code(400).send({ error: "Invalid filter." });
    const limit = integer(request.query.limit, 100, 200);
    const offset = integer(request.query.offset, 0, 100000);
    if (limit < 1)
      return reply.code(400).send({ error: "Limit must be positive." });
    return {
      ...store.list({ inbox, query, signature, limit, offset }),
      stats: store.stats(inbox),
    };
  });
  app.get(
    "/api/events/:id",
    async (request, reply) =>
      store.event(request.params.id) ||
      reply.code(404).send({ error: "Event not found." }),
  );
  app.get("/api/events/:id/export", async (request, reply) => {
    const event = store.event(request.params.id);
    if (!event) return reply.code(404).send({ error: "Event not found." });
    reply.header(
      "content-disposition",
      `attachment; filename="event-${event.id}.json"`,
    );
    return { schemaVersion: 1, redacted: true, event };
  });
  app.delete("/api/events/:id", async (request, reply) =>
    store.deleteEvent(request.params.id)
      ? { deleted: true }
      : reply.code(404).send({ error: "Event not found." }),
  );
  app.post("/api/events/clear", async (request, reply) => {
    const body = jsonBody(request);
    if (body.confirm !== "DELETE")
      return reply
        .code(400)
        .send({ error: "Explicit DELETE confirmation is required." });
    if (body.inbox !== undefined && typeof body.inbox !== "string")
      return reply.code(400).send({ error: "Invalid inbox." });
    return { deleted: store.clear(body.inbox || "") };
  });
  app.post(
    "/api/events/:id/replay",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const body = jsonBody(request);
      if (
        body.confirm !== true ||
        typeof body.target !== "string" ||
        body.target.length > 2048
      )
        return reply.code(400).send({
          error: "A target and explicit replay confirmation are required.",
        });
      const event = store.event(request.params.id);
      if (!event) return reply.code(404).send({ error: "Event not found." });
      if (!event.replayable)
        return reply
          .code(400)
          .send({ error: "Only captured JSON payloads can be replayed." });
      try {
        const result = await replay(body.target, event.body, event.id);
        if (store.event(event.id)) store.addReplay(event.id, result);
        return { ...result, redactedPayload: true };
      } catch {
        return reply.code(400).send({
          error:
            "Replay failed. Use a reachable loopback HTTP endpoint with a response under 64 KiB.",
        });
      }
    },
  );
  app.post("/api/demo", async (request, reply) => {
    if (!demo) return reply.code(404).send({ error: "Demo mode is disabled." });
    return { event: addDemoEvent(store, demoSequence++) };
  });
  app.all(
    "/hooks/:inbox/:token",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (demo)
        return reply.code(403).send({
          error: "Real webhook capture is disabled in the public demo.",
        });
      const inbox = store.inbox(request.params.inbox);
      if (!inbox || !sameSecret(request.params.token, inbox.token))
        return reply.code(404).send({ error: "Capture endpoint not found." });
      const raw = request.body || Buffer.alloc(0);
      const parsed = parsePayload(raw, request.headers["content-type"]);
      const label =
        typeof parsed.body?.type === "string"
          ? parsed.body.type.slice(0, 80)
          : "incoming.request";
      const event = store.addEvent(inbox.id, {
        method: request.method,
        label,
        ...parsed,
        signature: verifySignature(
          raw,
          request.headers["x-webhook-signature"],
          signingSecret,
        ),
        size: raw.length,
        headers: redact(request.headers),
        query: redact(request.query),
        synthetic: false,
      });
      return reply
        .code(202)
        .send({ captured: true, id: event.id, signature: event.signature });
    },
  );
  const root = resolve("dist");
  if (serveUi && existsSync(root)) {
    await app.register(staticFiles, {
      root,
      index: "index.html",
      list: false,
      wildcard: true,
    });
  }
  return app;
}
