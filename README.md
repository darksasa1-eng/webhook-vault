<h1 align="center">Webhook Vault</h1>

<p align="center">Your webhooks, decoded.</p>

<p align="center">
  <a href="https://github.com/darksasa1-eng/webhook-vault/actions/workflows/tests.yml"><img src="https://github.com/darksasa1-eng/webhook-vault/actions/workflows/tests.yml/badge.svg" alt="Tests"></a>
  <img src="https://img.shields.io/badge/Node.js-22.12%2B-e7a178?style=flat&labelColor=20262b" alt="Node.js 22.12 or newer">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-e7a178?style=flat&labelColor=20262b" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://darksasa1-eng.github.io/webhook-vault/">Website</a> &nbsp; / &nbsp;
  <a href="#install">Install</a> &nbsp; / &nbsp;
  <a href="docs/guide.md">Guide</a> &nbsp; / &nbsp;
  <a href="https://github.com/darksasa1-eng/webhook-vault/issues">Issues</a>
</p>

<p align="center"><img src="docs/assets/workspace.gif" width="1000" alt="Recorded Webhook Vault interface inspecting synthetic payloads, redacted headers, and filtered events"></p>

A local-first webhook inspector with a React dashboard, Fastify API, and SQLite persistence. Capture requests, inspect redacted JSON, verify a generic HMAC signature, and replay the stored redacted copy to a loopback endpoint.

| Capture                                  | Inspect                                          | Replay                                                     |
| :--------------------------------------- | :----------------------------------------------- | :--------------------------------------------------------- |
| Private inbox URLs and bounded retention | Search, filters, headers, query, and JSON export | Explicit approval, loopback only, no forwarded credentials |

## Install

Node.js 22.12 or newer. Native SQLite installation may need a compiler on platforms without a prebuilt binary.

```sh
git clone https://github.com/darksasa1-eng/webhook-vault.git
cd webhook-vault
npm ci
npm run build
npm start
```

Open `http://127.0.0.1:3000`. The first launch prints an admin access key and saves it to `.vault/admin.key`. Create an inbox, copy its capture URL, then send a request to it.

```sh
curl -X POST "$CAPTURE_URL" -H 'Content-Type: application/json' -d '{"type":"order.created","data":{"order_id":"demo-01","api_key":"example-secret"}}'
```

Set `CAPTURE_URL` to your actual inbox URL. Known secret fields are masked before storage; arbitrary personal data may remain. Review exports before sharing. Non-JSON and malformed JSON bodies are omitted.

## Explore safely

```sh
VAULT_DEMO=1 npm start
```

Demo mode uses in-memory synthetic events. Real capture, replay, deletion, and inbox creation are disabled. The animation above is recorded from this mode.

## Boundaries that matter

- Binds to loopback by default. No account, telemetry, hosted tunnel, or cloud sync.
- Admin APIs require an access key. Capture URLs are separate secret capabilities.
- Replay sends only stored redacted JSON as POST. It is not a byte-for-byte or signed-request reproduction.
- HMAC uses `X-Webhook-Signature: sha256=<hex>` with `WEBHOOK_SIGNING_SECRET`. It is not a provider-specific verification SDK or a freshness check.
- Retains at most 1,000 events for seven days. Bodies are limited to 256 KiB.

Alpha release for single-user local development. Do not expose the admin UI directly to the internet.

[Configuration and API](docs/guide.md) · [Security](SECURITY.md) · [Contribute](CONTRIBUTING.md) · [MIT License](LICENSE)

Built by [Sasa Dev](https://github.com/darksasa1-eng).
