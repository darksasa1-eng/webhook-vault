import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { createApp } from "./app.js";

process.umask(0o077);
const demo = process.env.VAULT_DEMO === "1";
const directory = resolve(process.env.VAULT_DATA_DIR || ".vault");
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("PORT must be an integer between 1 and 65535.");
let adminKey = process.env.VAULT_ADMIN_KEY;
if (!demo && !adminKey) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const keyPath = join(directory, "admin.key");
  if (existsSync(keyPath)) adminKey = readFileSync(keyPath, "utf8").trim();
  else {
    adminKey = randomBytes(32).toString("hex");
    writeFileSync(keyPath, adminKey + "\n", { mode: 0o600, flag: "wx" });
    console.log(`Admin access key: ${adminKey}`);
  }
  console.log(`Admin access key file: ${keyPath}`);
}
const app = await createApp({
  database: demo ? ":memory:" : join(directory, "vault.sqlite"),
  adminKey,
  demo,
  signingSecret: process.env.WEBHOOK_SIGNING_SECRET || "",
});
await app.listen({ port, host });
console.log(`Webhook Vault 0.1.0 listening on http://${host}:${port}`);
if (demo)
  console.log(
    "Public demo mode: synthetic data only; capture and replay are disabled.",
  );
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, async () => {
    await app.close();
    process.exit(0);
  });
