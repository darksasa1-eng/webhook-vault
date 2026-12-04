import { createHmac } from "node:crypto";
import { parsePayload, redact, verifySignature } from "./security.js";

const samples = [
  {
    inbox: 0,
    body: {
      id: "evt_demo_1042",
      type: "payment.completed",
      created: "2026-01-01T12:00:00Z",
      data: {
        order_id: "ord_0084",
        amount: 4900,
        currency: "USD",
        customer: { name: "Alex Morgan", email: "alex@example.com" },
        api_key: "demo-key-never-store",
      },
    },
  },
  {
    inbox: 1,
    body: {
      type: "push",
      repository: { name: "example-app", branch: "main" },
      sender: "demo-developer",
      commits: [{ message: "Ship the checkout update", id: "b48f02a" }],
      token: "demo-token-never-store",
    },
  },
  {
    inbox: 0,
    body: {
      type: "subscription.created",
      data: {
        plan: "Studio",
        interval: "monthly",
        customer_id: "cus_0028",
        secret: "demo-secret-never-store",
      },
    },
  },
  {
    inbox: 2,
    body: {
      type: "order.fulfilled",
      data: { order_id: "ord_0082", items: 3, tracking: "DEMO-TRACK-01" },
    },
  },
  {
    inbox: 1,
    body: {
      type: "deployment.completed",
      environment: "preview",
      status: "ready",
      duration_ms: 1840,
    },
  },
];

export function addDemoEvent(store, index = 0) {
  const inboxes = store.inboxes();
  const sample = samples[index % samples.length];
  const inbox = inboxes[sample.inbox];
  const raw = Buffer.from(JSON.stringify(sample.body));
  const secret = "public-demo-signing-key";
  const signature =
    "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  return store.addEvent(inbox.id, {
    method: "POST",
    label: sample.body.type,
    signature: verifySignature(raw, signature, secret),
    size: raw.length,
    ...parsePayload(raw, "application/json"),
    headers: redact({
      "content-type": "application/json",
      "user-agent": "Webhook-Vault-Demo/0.1.0",
      "x-webhook-signature": signature,
      authorization: "Bearer public-demo-only",
    }),
    query: {},
    synthetic: true,
  });
}

export function seedDemo(store) {
  if (store.inboxes().length) return;
  for (const name of [
    "Payment events",
    "Repository activity",
    "Order lifecycle",
  ])
    store.createInbox(name);
  for (let index = samples.length - 1; index >= 0; index--)
    addDemoEvent(store, index);
}
