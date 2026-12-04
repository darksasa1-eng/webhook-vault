# Webhook Vault guide

## Run

Requires Node.js 22.12 or newer. Node.js 22 and 24 are CI targets. SQLite uses a native module; unsupported prebuilt platforms may require the toolchain documented by better-sqlite3. Mobile and Termux installation is not validated.

```sh
npm ci
npm run build
npm start
```

The server defaults to `http://127.0.0.1:3000`. No development server is needed after building. Frontend requests use same-origin relative URLs.

The first private-mode launch creates `.vault/admin.key` and prints the key once. Subsequent launches read the same file. Alternatively, supply `VAULT_ADMIN_KEY` through your secure environment configuration. Keys must be at least 24 characters. The UI keeps the entered key in session storage, not persistent local storage.

To rotate an automatically generated admin key, stop the server and remove only `.vault/admin.key`, then restart. The database remains intact. Update any environment-supplied key separately. Existing browser sessions will need the new key.

## Configuration

| Variable                 | Default                     | Purpose                                        |
| :----------------------- | :-------------------------- | :--------------------------------------------- |
| `HOST`                   | `127.0.0.1`                 | Server bind address                            |
| `PORT`                   | `3000`                      | Listening port, from 1 to 65535                |
| `VAULT_DATA_DIR`         | `.vault`                    | Private SQLite and generated-key directory     |
| `VAULT_ADMIN_KEY`        | Generated and saved locally | Bearer key for admin APIs                      |
| `WEBHOOK_SIGNING_SECRET` | Empty                       | Generic HMAC SHA-256 verification key          |
| `VAULT_DEMO`             | `0`                         | Set to `1` for public-safe synthetic demo mode |

POSIX shell demo command:

```sh
VAULT_DEMO=1 npm start
```

PowerShell equivalent:

```powershell
$env:VAULT_DEMO="1"
npm start
```

Demo mode uses in-memory data and never opens the configured SQLite database or admin-key file. Reads and predefined synthetic-event creation are available without authentication. Submitted demo payloads are ignored. Real capture, replay, inbox creation, token rotation, and deletion are disabled. Demo data disappears on restart.

## Inbox workflow

Unlock the UI and create an inbox. Each inbox has an independent random capability token embedded in its capture URL. The admin inbox list can reveal that URL. Do not publish it, commit it, or send it to an untrusted person.

Set `CAPTURE_URL` to the URL copied from the UI, then send a test request:

```sh
curl -X POST "$CAPTURE_URL" -H 'Content-Type: application/json' -d '{"type":"order.created","token":"do-not-store","data":{"amount":4900,"currency":"USD"}}'
```

Use inbox navigation to narrow the event stream. Search matches literal substrings of event labels or methods. Signature filters distinguish valid, invalid, missing, and unconfigured verification. Updates poll every 2.5 seconds while the tab is visible; pause stops automatic refresh. The refresh button and filter changes still load data while paused.

Select an inbox to copy or rotate its capture URL. Rotation invalidates the previous URL immediately. Inbox deletion removes its active events and replay history after confirmation. Individual event deletion also requires UI confirmation. Local database deletion is not a guarantee of forensic erasure from WAL files, backups, or storage devices.

A `202` capture response means the request was recorded. It does not mean the signature was valid or the payload was trusted.

## Stored data and redaction

Payloads are limited to 256 KiB. Valid JSON is parsed and redacted before insertion. Original raw bytes are used for signature verification and then discarded by application code. Raw request buffers still exist temporarily in process memory.

Known secret-looking keys, including authorization, cookies, passwords, tokens, API keys, signatures, and common card/SSN names, are masked recursively. Common token patterns and secret assignments in strings are also masked. Depth, array length, object entry count, and string length are bounded; deep or very large structures may be truncated.

Redaction is heuristic, not a data-loss-prevention guarantee. Email addresses, names, addresses, unknown credential formats, and personal data can remain. Captured headers and query parameters also pass through the same redaction logic. Do not send production secrets or personal data merely to test the tool. Review every export.

Malformed JSON, non-JSON bodies, and empty bodies are not stored as raw content and cannot be replayed. Their metadata remains inspectable. JSON property order and whitespace can change after parsing. Invalid text encoding is not preserved byte-for-byte. The UI and JSON exports show the stored representation, not the original request.

Capture URL tokens are not stored as an event path. Inbox capability tokens are stored in the private database so an authenticated admin can copy URLs later. The database is not encrypted.

## Signature verification

Configure `WEBHOOK_SIGNING_SECRET`. Send a hexadecimal HMAC SHA-256 over the exact original request-body bytes in this header:

```text
X-Webhook-Signature: sha256=<64 hexadecimal characters>
```

Results are `valid`, `invalid`, `missing`, or `unconfigured`. A matched signature does not prove freshness, sender identity outside your key-management assumptions, or protection against repeated delivery. Invalid or missing signatures are still captured for debugging. Vault does not execute business actions based on them.

This generic format is not automatic Stripe, GitHub, or other provider-specific verification. Timestamped signatures, provider header names, key rotation, challenge responses, and provider canonicalization rules need their own integration. Never relabel a generic match as full provider verification.

## Replay

Select an event and choose Replay request. Provide a loopback HTTP endpoint and explicitly authorize the action. Addresses are interpreted on the Vault server, not on the browser's device.

Only `http://localhost`, `http://127.0.0.1`, and `http://[::1]` destinations are allowed. `localhost` is pinned to numeric IPv4 loopback instead of resolving DNS. Other private-network, link-local, public, HTTPS, credential-bearing, and fragment-bearing URLs are rejected. URL parsing may normalize equivalent numeric loopback spellings.

Replay always sends POST with the stored redacted JSON. Captured authorization, cookies, query parameters, methods, and signatures are not forwarded. A new content type, content length, user agent, and `X-Vault-Replay` event ID are generated. Use a disposable receiver; do not use replay to invoke sensitive local services.

Replay has a three-second absolute deadline and a 64 KiB response-body limit. Responses are counted and discarded, not saved. Redirects are reported but never followed. HTTP status and timing are saved as history only after a complete response; failed attempts return an error without a history row. A non-2xx response is still a completed HTTP exchange, not a successful business action.

Replay is not a general HTTP client, original signed-request reproduction, or automatic retry queue. There is no background replay job.

## API

Admin routes require `Authorization: Bearer <admin-key>` in private mode. The public configuration and health routes expose no credentials. There are no cross-origin CORS grants or query-parameter admin keys.

| Method               | Route                     | Purpose                                                           |
| :------------------- | :------------------------ | :---------------------------------------------------------------- |
| `GET`                | `/health`                 | Liveness                                                          |
| `GET`                | `/api/config`             | Public mode and limits                                            |
| `GET`                | `/api/inboxes`            | List inboxes and private capture URLs                             |
| `POST`               | `/api/inboxes`            | Create with JSON `name`                                           |
| `DELETE`             | `/api/inboxes/:id`        | Delete inbox and active contents                                  |
| `POST`               | `/api/inboxes/:id/rotate` | Rotate the capture capability                                     |
| `GET`                | `/api/events`             | List summaries and statistics                                     |
| `GET`                | `/api/events/:id`         | Inspect a redacted event                                          |
| `GET`                | `/api/events/:id/export`  | Download versioned JSON export                                    |
| `DELETE`             | `/api/events/:id`         | Delete one event                                                  |
| `POST`               | `/api/events/clear`       | Clear active events with `confirm: "DELETE"` and optional `inbox` |
| `POST`               | `/api/events/:id/replay`  | Replay with JSON `target` and `confirm: true`                     |
| `POST`               | `/api/demo`               | Create one predefined event in demo mode only                     |
| Any supported method | `/hooks/:inbox/:token`    | Capture using a private inbox capability                          |

Event-list query fields are `inbox`, `query`, `signature`, `limit`, and `offset`. Default page size is 100, maximum 200. The UI uses pages of 50. Filter strings are limited to 128 characters. There are at most 20 inboxes, 1000 retained events, and seven days of active event retention.

Pruning runs on startup, insertion, and event-list/statistics reads, not on a background timer. Expired rows can remain on disk while the application is idle. Storage limits do not mean secure deletion.

Requests are rate-limited per apparent client IP: 240 per minute for ordinary routes, 120 per minute for capture, and 10 per minute for replay. Proxy forwarding headers are not trusted for client identity. Shared proxies can therefore share limits.

Typical responses are `400` for invalid input or replay failure, `401` for missing admin authorization, `403` for disabled demo actions, `404` for missing resources or invalid capture capabilities, `413` for oversized bodies, and `429` for rate limits. Error bodies intentionally omit raw exceptions and upstream response data.

## Network boundary

Loopback binding is intentional. A remote webhook provider cannot deliver to your laptop's localhost URL directly. If you need external delivery, configure a trusted TLS reverse proxy or tunnel yourself and expose only intended capture routes. This project does not create or endorse a public tunnel.

Binding to `0.0.0.0` makes the server reachable from other interfaces. Do not expose private-mode admin pages over the public internet or plain HTTP. Bearer keys and capture capabilities need transport protection outside loopback. Default request logging is disabled so capture URLs and payloads are not printed by the application; an external proxy can still log them.

A Vite development server is optional. Run the backend on port 3000 and `npm run dev` in another terminal. Vite proxies API and capture requests on the server side. Build and run the single-server setup for normal local use.

## Validation

```sh
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:e2e
```

Backend tests cover redaction, signature bytes, capture authentication, retention, persistence, bounded replay, and API validation. Chromium tests cover desktop and mobile layouts, live controls, filtering, export, private login, and real capture. Other browsers and operating systems still require broader validation before a stable release.
