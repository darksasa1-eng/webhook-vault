import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:4179", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 1000 } } },
    {
      name: "mobile",
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      command: "node server/index.js",
      url: "http://127.0.0.1:4179/health",
      reuseExistingServer: false,
      env: { VAULT_DEMO: "1", HOST: "127.0.0.1", PORT: "4179" },
    },
    {
      command: "node server/index.js",
      url: "http://127.0.0.1:4180/health",
      reuseExistingServer: false,
      env: {
        VAULT_DEMO: "0",
        VAULT_ADMIN_KEY: "browser-test-key-not-a-real-secret-123456",
        VAULT_DATA_DIR: join(tmpdir(), `webhook-vault-browser-${process.pid}`),
        HOST: "127.0.0.1",
        PORT: "4180",
      },
    },
  ],
});
