import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import http from "node:http";

const sensitive =
  /authorization|cookie|password|passwd|secret|token|api[-_]?key|signature|credit[-_]?card|card[-_]?number|ssn/i;

export function sameSecret(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = createHash("sha256").update(left).digest();
  const b = createHash("sha256").update(right).digest();
  return timingSafeEqual(a, b);
}

export function redact(value, depth = 0) {
  if (depth > 16) return "[DEPTH LIMIT]";
  if (Array.isArray(value))
    return value.slice(0, 1000).map((item) => redact(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 1000)
        .map(([key, item]) => [
          key,
          sensitive.test(key) ? "[REDACTED]" : redact(item, depth + 1),
        ]),
    );
  }
  if (typeof value === "string") {
    return value
      .slice(0, 32768)
      .replace(
        /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]{16,})\b/g,
        "[REDACTED]",
      )
      .replace(/\b(Bearer\s+)[^\s,;]+/gi, "$1[REDACTED]")
      .replace(
        /\b(password|secret|token|api[_-]?key)\s*[=:]\s*[^\s,;&]+/gi,
        "$1=[REDACTED]",
      );
  }
  return value;
}

export function parsePayload(buffer, contentType = "") {
  if (!buffer?.length)
    return { body: null, replayable: false, format: "empty" };
  if (!contentType.toLowerCase().includes("json"))
    return {
      body: "[Non-JSON payload omitted]",
      replayable: false,
      format: "omitted",
    };
  try {
    const body = JSON.parse(buffer.toString("utf8"));
    return { body: redact(body), replayable: true, format: "json" };
  } catch {
    return {
      body: "[Invalid JSON payload omitted]",
      replayable: false,
      format: "invalid",
    };
  }
}

export function verifySignature(buffer, signature, secret) {
  if (!secret) return "unconfigured";
  if (!signature) return "missing";
  if (
    typeof signature !== "string" ||
    !/^sha256=[a-f0-9]{64}$/i.test(signature)
  )
    return "invalid";
  const expected = createHmac("sha256", secret).update(buffer).digest("hex");
  return sameSecret(signature.slice(7).toLowerCase(), expected)
    ? "valid"
    : "invalid";
}

export function replayTarget(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error("Enter a valid loopback HTTP URL.");
  }
  if (url.protocol !== "http:" || url.username || url.password || url.hash)
    throw new Error("Replay requires HTTP without credentials or fragments.");
  const host = url.hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host))
    throw new Error("Replay is restricted to localhost, 127.0.0.1, or ::1.");
  return {
    hostname: host === "[::1]" ? "::1" : "127.0.0.1",
    port: url.port || "80",
    path: url.pathname + url.search,
  };
}

export function replayRequest(target, body, eventId, timeout = 3000) {
  const destination = replayTarget(target);
  const payload = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    let finished = false;
    const started = Date.now();
    let timer;
    const finish = (error, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (error) reject(new Error(error));
      else resolve(value);
    };
    const request = http.request(
      {
        ...destination,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": payload.length,
          "user-agent": "Webhook-Vault/0.1.0",
          "x-vault-replay": eventId,
        },
        agent: false,
      },
      (response) => {
        let size = 0;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > 65536) {
            finish("Replay response exceeded 64 KiB.");
            response.destroy();
            request.destroy();
          }
        });
        response.on("end", () =>
          finish(null, {
            status: response.statusCode,
            latencyMs: Date.now() - started,
            responseBytes: size,
          }),
        );
        response.on("error", () =>
          finish("Replay response could not be read."),
        );
      },
    );
    request.on("error", () =>
      finish("Replay could not reach the local endpoint."),
    );
    timer = setTimeout(() => {
      finish("Replay timed out.");
      request.destroy();
    }, timeout);
    request.end(payload);
  });
}
