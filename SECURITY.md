# Security policy

Webhook Vault is alpha software for single-user local development, not a production event gateway, encrypted secret manager, or forensic archive. Only the latest release receives fixes.

Report sensitive issues through GitHub private vulnerability reporting. If it is unavailable, request a private contact without posting exploit details or credentials publicly.

## Trust boundaries

Private mode binds to loopback by default and requires a bearer admin key for data and management APIs. Capture endpoints use independent random URL capabilities. Treat both as credentials. Do not expose the admin UI directly to the public internet. Use TLS and carefully scoped proxy routes if external capture is required. External proxies may log URL capabilities even though the application does not log requests.

Generated admin keys and SQLite files use owner-only permissions where the platform supports them. Capability tokens are stored in the database. The database is not encrypted. Process memory, browser session storage, exports, backups, and device access remain part of the security boundary. Do not rely on local file permissions to protect a compromised account.

## Payload privacy

Known secret field names and selected string patterns are redacted before storage. Raw bytes are used temporarily for signature verification. Non-JSON and malformed JSON bodies are omitted. Redaction is incomplete by design: unknown credentials, identifiers, personal data, and free text can remain. The tool does not perform comprehensive personal-data detection. Review payloads and exports before sharing them.

A generic HMAC match verifies only a shared-key calculation over the original bytes. It does not provide provider-specific verification, timestamp validation, freshness, or replay protection. Invalid signatures are still recorded for inspection. A capture acknowledgment is not a trust decision.

## Replay safety

Replay requires admin authorization and explicit confirmation. Targets are restricted to loopback HTTP, DNS is not used for localhost, redirects are not followed, response reads are bounded, and a three-second absolute deadline is enforced. Captured credentials and signatures are never forwarded automatically. Only stored redacted JSON is sent as POST.

These controls reduce accidental network reach but do not make every local service safe to invoke. A user-authorized replay can have side effects. Use a disposable receiver and never point replay at a sensitive local service. HTTP success codes do not imply a successful or safe business operation.

## Demo and retention

Public demo mode uses only synthetic data in memory. Capture, replay, destructive actions, and inbox creation are disabled. Never modify demo mode to accept real sensitive payloads on a public host without a separate security review.

Retention limits bound active events, not physical disk remnants. Pruning is activity-driven. Deletion does not guarantee erasure from SQLite WAL files, backups, browser memory, or storage hardware. Rate limits use the apparent connection IP; shared reverse proxies can share quotas.

The UI has no telemetry or external asset dependencies. React escapes displayed payload strings. A restrictive content security policy is served with the application, but the tool is not a sandbox for untrusted browser extensions or a substitute for OS security updates.
