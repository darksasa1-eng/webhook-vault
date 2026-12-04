# Contributing

Open an issue before adding a provider integration, new capture format, remote replay, or a major UI feature. Keep changes focused and reproducible.

```sh
npm ci
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:e2e
```

Use English throughout repository content. Do not add code comments or emojis. Prefer clear names, small functions, and tests that explain behavior through assertions.

Preserve the security boundaries: private admin APIs, secret capture capabilities, redaction before storage, bounded payloads, explicit replay approval, and loopback-only replay. Never commit real payloads, admin keys, databases, capability URLs, screenshots of private data, or provider credentials.

Test both successful and unsuccessful paths. UI changes should be exercised at desktop and mobile widths. Browser tests use synthetic data and disposable local keys only. Native SQLite changes require testing on the supported Node.js versions.

Run `npm run format` before submitting a pull request. Keep the README short; put detailed operational behavior in the guide. Do not present synthetic screenshots as production traffic or make unsupported privacy and security guarantees.
