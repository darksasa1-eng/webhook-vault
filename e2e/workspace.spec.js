import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function openDemo(page) {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Your webhooks, decoded." }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Inspect payment.completed", exact: true })
    .first()
    .click();
  await expect(page.getByRole("tabpanel")).toContainText("payment.completed");
}

test("renders the workspace without browser errors", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openDemo(page);
  await expect(
    page.getByText("Interactive demo", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tabpanel")).toContainText("[REDACTED]");
  expect(errors).toEqual([]);
});

test("switches payload and header tabs", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("tab", { name: /Headers/ }).click();
  await expect(page.getByRole("tabpanel")).toContainText("authorization");
  await expect(page.getByRole("tabpanel")).toContainText("[REDACTED]");
  await page.getByRole("tab", { name: "Query", exact: true }).click();
  await expect(page.getByRole("tabpanel")).toContainText("{}");
});

test("searches events and displays an empty result", async ({ page }) => {
  await openDemo(page);
  await page
    .getByRole("textbox", { name: "Search events" })
    .fill("order.fulfilled");
  await expect(
    page.getByRole("button", { name: "Inspect order.fulfilled", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Inspect payment.completed",
      exact: true,
    }),
  ).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Search events" })
    .fill("no-such-event");
  await expect(
    page.getByRole("heading", { name: "No events here. Yet." }),
  ).toBeVisible();
});

test("filters signature results", async ({ page }) => {
  await openDemo(page);
  await page.getByLabel("Filter signatures").selectOption("invalid");
  await expect(
    page.getByRole("heading", { name: "No events here. Yet." }),
  ).toBeVisible();
  await page.getByLabel("Filter signatures").selectOption("valid");
  await expect(
    page
      .getByRole("button", { name: "Inspect payment.completed", exact: true })
      .first(),
  ).toBeVisible();
});

test("pauses and resumes live polling", async ({ page }) => {
  await openDemo(page);
  await page
    .getByRole("button", { name: "Pause updates", exact: true })
    .click();
  await expect(page.getByText("Updates paused", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Resume updates", exact: true })
    .click();
  await expect(page.getByText("Live polling", { exact: true })).toBeVisible();
});

test("creates synthetic events while blocking replay", async ({ page }) => {
  await openDemo(page);
  const response = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/demo") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Send test event", exact: true })
    .click();
  expect((await response).status()).toBe(200);
  await expect(page.getByRole("status")).toContainText(
    "Synthetic event captured",
  );
  await expect(
    page.getByRole("button", { name: "Replay request", exact: true }),
  ).toBeDisabled();
});

test("exports only redacted JSON", async ({ page }) => {
  await openDemo(page);
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON", exact: true }).click();
  const download = await waiting;
  const data = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(data.redacted).toBe(true);
  expect(data.event.body.data.api_key).toBe("[REDACTED]");
});

test("fits the viewport without horizontal overflow", async ({ page }) => {
  await openDemo(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("private mode requires login and inspects a real captured request", async ({
  page,
  request,
}) => {
  const headers = {
    authorization: "Bearer browser-test-key-not-a-real-secret-123456",
  };
  const response = await request.post("http://127.0.0.1:4180/api/inboxes", {
    headers,
    data: { name: "Browser test" },
  });
  const box = await response.json();
  await request.post(`http://127.0.0.1:4180${box.path}`, {
    data: { type: "browser.captured", token: "private-browser-token" },
  });
  await page.goto("http://127.0.0.1:4180");
  await expect(
    page.getByRole("heading", { name: "Your local event workspace." }),
  ).toBeVisible();
  await page
    .getByLabel("Admin access key")
    .fill("browser-test-key-not-a-real-secret-123456");
  await page.getByRole("button", { name: "Unlock workspace" }).click();
  await page
    .getByRole("button", { name: "Inspect browser.captured", exact: true })
    .first()
    .click();
  await expect(page.getByRole("tabpanel")).toContainText("[REDACTED]");
  await expect(page.getByRole("tabpanel")).not.toContainText(
    "private-browser-token",
  );
  await page
    .getByRole("button", { name: "Replay request", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Replay request", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page
    .getByRole("button", { name: "Lock workspace", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your local event workspace." }),
  ).toBeVisible();
});
