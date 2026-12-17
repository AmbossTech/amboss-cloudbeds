import assert from "node:assert/strict";
import test from "node:test";
import { POST as retry } from "../app/api/payments/[txId]/retry/route";
import { POST as webhook } from "../app/webhooks/amboss/[propertyToken]/route";
import { PAYMENT_METHOD_TYPE } from "../src/lib/constants";
import { sql } from "../src/lib/db";
import { signWebhook, verifyWebhook, WEBHOOK_INVALID_LIMIT_PER_IP, WEBHOOK_LIMIT_PER_PROPERTY } from "../src/lib/webhook";
import { addProperty, adminToken, formBody, headerValue, resetAll, mockHttp, type Call } from "./helpers";

const AMBOSS_IP = "34.120.0.10";

function event(input: { token: string; propertyId?: string; eventId?: string; txId?: string; currency?: string; type?: string; direction?: string; metadata?: unknown }) {
  const txId = input.txId ?? "tx_1";
  const eventType = input.type ?? "payment.completed";
  return {
    id: input.eventId ?? `${eventType}:${txId}`,
    event_type: eventType,
    environment: "production",
    environment_id: "env_1",
    wallet_id: "5e4b1e2a-9f3c-4a5b-8c7d-1234567890ab",
    node_id: "node_1",
    data: {
      id: txId,
      direction: input.direction ?? "receive",
      status: "completed",
      amount: { amount: "163333", asset_id: "btc", asset_symbol: "BTC", precision: 8 },
      description: "Reservation #12345 — MXN 2,450.00",
      settled_at: new Date().toISOString(),
      metadata:
        "metadata" in input
          ? input.metadata
          : {
              propertyToken: input.token,
              reservationId: "12345",
              propertyId: input.propertyId ?? "1001",
              originalAmount: "2450.00",
              originalCurrency: input.currency ?? "MXN",
              chargeKind: "deposit",
            },
    },
  };
}

function signed(token: string, secret: string, body: unknown, options: { signature?: string; ip?: string } = {}) {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  return new Request(`http://localhost/webhooks/amboss/${token}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": options.ip ?? AMBOSS_IP,
      "x-webhook-event": (body as { event_type?: string }).event_type ?? "",
      "x-webhook-signature": options.signature ?? signWebhook(secret, timestamp, raw),
      "x-webhook-timestamp": timestamp,
    },
    body: raw,
  });
}

const deliver = (token: string, request: Request) => webhook(request, { params: Promise.resolve({ propertyToken: token }) });

function cloudbeds(onPost: () => Response = () => Response.json({ success: true, paymentID: "pay_99" })) {
  return mockHttp(async (call: Call) => {
    if (call.url.includes("postPayment")) return onPost();
    if (call.url.includes("putReservation")) throw new Error("putReservation must never be called");
    return new Response("no", { status: 500 });
  });
}

test("signature check matches Amboss: hex HMAC-SHA256 of timestamp.body, 5-minute tolerance", () => {
  const raw = JSON.stringify({ id: "e", event_type: "payment.completed", data: { id: "t" } });
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  const signature = signWebhook("whsec_abc", ts, raw);
  assert.match(signature, /^[0-9a-f]{64}$/);
  assert.equal(verifyWebhook({ secret: "whsec_abc", signature, timestamp: ts, rawBody: raw, nowMs: now }).ok, true);
  assert.deepEqual(verifyWebhook({ secret: "whsec_abc", signature, timestamp: ts, rawBody: raw, nowMs: now + 301_000 }), {
    ok: false,
    status: 400,
    reason: "timestamp out of range",
  });
  assert.equal(verifyWebhook({ secret: "whsec_other", signature, timestamp: ts, rawBody: raw, nowMs: now }).ok, false);
  assert.equal(verifyWebhook({ secret: "", signature: signWebhook("", ts, raw), timestamp: ts, rawBody: raw, nowMs: now }).ok, false);
});

test("a signed payment posts once to Cloudbeds, and redelivery is a duplicate", async () => {
  await resetAll();
  const property = await addProperty();
  const calls = await cloudbeds();
  const body = event({ token: property.token });
  const first = await deliver(property.token, signed(property.token, "whsec_condesa", body));
  const second = await deliver(property.token, signed(property.token, "whsec_condesa", body));
  assert.equal(first.status, 200);
  assert.equal(await first.text(), "posted");
  assert.equal(await second.text(), "duplicate");
  const posts = calls.filter((call) => call.url.includes("postPayment"));
  assert.equal(posts.length, 1);
  const form = formBody(posts[0]!);
  assert.equal(form.get("type"), PAYMENT_METHOD_TYPE);
  assert.equal(form.get("amount"), "2450.00");
  assert.equal(form.get("description"), "tx_1");
  assert.equal(form.get("reservationID"), "12345");
  assert.equal(form.get("propertyID"), "1001");
  assert.equal(form.get("isDeposit"), "true");
  assert.equal(headerValue(posts[0]!, "x-api-key"), "cb-test-key-condesa");
  assert.equal(calls.some((call) => call.url.includes("putReservation")), false);
  const [claim] = await sql<{ status: string; cloudbeds_payment_id: string }>("select status, cloudbeds_payment_id from amboss_tx_claims");
  assert.deepEqual(claim, { status: "posted", cloudbeds_payment_id: "pay_99" });
});

test("a second event id for the same transaction does not post twice", async () => {
  await resetAll();
  const property = await addProperty();
  const calls = await cloudbeds();
  await deliver(property.token, signed(property.token, "whsec_condesa", event({ token: property.token, eventId: "evt_a" })));
  const second = await deliver(property.token, signed(property.token, "whsec_condesa", event({ token: property.token, eventId: "evt_b" })));
  assert.equal(await second.text(), "duplicate");
  assert.equal(calls.filter((call) => call.url.includes("postPayment")).length, 1);
});

test("pending, outgoing, and non-connector payments are acknowledged and ignored", async () => {
  await resetAll();
  const property = await addProperty();
  const calls = await cloudbeds();
  for (const body of [
    event({ token: property.token, type: "payment.pending", txId: "a" }),
    event({ token: property.token, type: "payment.expired", txId: "b" }),
    event({ token: property.token, direction: "send", txId: "c" }),
    event({ token: property.token, metadata: undefined, txId: "d" }),
    event({ token: property.token, metadata: { order_id: "woo-1" }, txId: "e" }),
  ]) {
    const response = await deliver(property.token, signed(property.token, "whsec_condesa", body));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "ignored");
  }
  assert.equal(calls.length, 0);
  assert.equal((await sql("select 1 from reconciliation_log")).length, 0);
});

test("verified events for another property or currency are rejected and logged", async () => {
  await resetAll();
  const property = await addProperty();
  const calls = await cloudbeds();
  const mismatch = await deliver(property.token, signed(property.token, "whsec_condesa", event({ token: property.token, propertyId: "9999", txId: "m1" })));
  assert.equal(mismatch.status, 409);
  const currency = await deliver(property.token, signed(property.token, "whsec_condesa", event({ token: property.token, currency: "USD", txId: "m2" })));
  assert.equal(currency.status, 422);
  assert.equal(calls.length, 0);
  const rows = await sql<{ status: string }>("select status from reconciliation_log");
  assert.deepEqual(rows.map((row) => row.status), ["rejected", "rejected"]);
});

test("an invalid signature is rejected without posting or logging", async () => {
  await resetAll();
  const property = await addProperty();
  const calls = await cloudbeds();
  const response = await deliver(property.token, signed(property.token, "whsec_condesa", event({ token: property.token }), { signature: "ab".repeat(32) }));
  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await sql("select 1 from reconciliation_log")).length, 0);
});

test("a flood of forged webhooks cannot use up the property's quota for real Amboss deliveries", async () => {
  await resetAll();
  const property = await addProperty();
  await cloudbeds();
  const attacker = "198.51.100.66";
  for (let i = 0; i < WEBHOOK_LIMIT_PER_PROPERTY + 50; i += 1) {
    const forged = signed(property.token, "whsec_wrong", event({ token: property.token, txId: `f${i}` }), { ip: attacker });
    const status = (await deliver(property.token, forged)).status;
    assert.equal(status, i < WEBHOOK_INVALID_LIMIT_PER_IP ? 401 : 429);
  }
  const unsigned = new Request(`http://localhost/webhooks/amboss/${property.token}`, { method: "POST", headers: { "x-forwarded-for": attacker }, body: "{}" });
  assert.equal((await deliver(property.token, unsigned)).status, 429);

  const real = await deliver(property.token, signed(property.token, "whsec_condesa", event({ token: property.token })));
  assert.equal(real.status, 200);
  assert.equal(await real.text(), "posted");
  // Behind a proxy that hides client addresses, Amboss may arrive from the attacker's address.
  const sameAddress = signed(property.token, "whsec_condesa", event({ token: property.token, txId: "tx_2" }), { ip: attacker });
  assert.equal(await (await deliver(property.token, sameAddress)).text(), "posted");
});

test("forged requests from unknown endpoints are throttled per caller", async () => {
  await resetAll();
  const property = await addProperty();
  const missing = "y".repeat(43);
  for (let i = 0; i < WEBHOOK_INVALID_LIMIT_PER_IP; i += 1) {
    assert.equal((await deliver(missing, signed(missing, "x", {}, { ip: "198.51.100.9" }))).status, 404);
  }
  assert.equal((await deliver(missing, signed(missing, "x", {}, { ip: "198.51.100.9" }))).status, 429);
  await cloudbeds();
  assert.equal((await deliver(property.token, signed(property.token, "whsec_condesa", event({ token: property.token })))).status, 200);
});

test("verified deliveries are limited per property", async () => {
  await resetAll();
  const property = await addProperty();
  await cloudbeds();
  for (let i = 0; i < WEBHOOK_LIMIT_PER_PROPERTY; i += 1) {
    const ignored = event({ token: property.token, type: "payment.pending", txId: `p${i}` });
    assert.equal((await deliver(property.token, signed(property.token, "whsec_condesa", ignored))).status, 200);
  }
  const over = await deliver(property.token, signed(property.token, "whsec_condesa", event({ token: property.token })));
  assert.equal(over.status, 429);
});

test("a property without a webhook secret refuses every webhook", async () => {
  await resetAll();
  const property = await addProperty({ ambossWebhookSecret: "" });
  await cloudbeds();
  const response = await deliver(property.token, signed(property.token, "", event({ token: property.token })));
  assert.equal(response.status, 401);
});

test("a failed Cloudbeds post is retried by Amboss or by an admin, and posts once", async () => {
  await resetAll();
  const property = await addProperty();
  let attempt = 0;
  await cloudbeds(() => {
    attempt += 1;
    return attempt === 1 ? Response.json({ success: false, message: "temporary" }) : Response.json({ success: true, paymentID: "pay_retry" });
  });
  const body = event({ token: property.token });
  assert.equal((await deliver(property.token, signed(property.token, "whsec_condesa", body))).status, 502);
  const retried = await retry(
    new Request("http://localhost/api/payments/tx_1/retry", { method: "POST", headers: { authorization: `Bearer ${adminToken}` } }),
    { params: Promise.resolve({ txId: "tx_1" }) },
  );
  assert.equal(retried.status, 200);
  assert.deepEqual(await retried.json(), { outcome: "posted" });
  assert.equal(attempt, 2);
  assert.equal(await (await deliver(property.token, signed(property.token, "whsec_condesa", body))).text(), "duplicate");
  assert.equal(attempt, 2);
  const rows = await sql<{ status: string }>("select status from reconciliation_log order by id");
  assert.deepEqual(rows.map((row) => row.status), ["failed", "posted", "duplicate"]);
});

test("a success response without a payment id still counts as posted", async () => {
  await resetAll();
  const property = await addProperty();
  const calls = await cloudbeds(() => Response.json({ success: true }));
  const body = event({ token: property.token });
  assert.equal(await (await deliver(property.token, signed(property.token, "whsec_condesa", body))).text(), "posted");
  assert.equal(await (await deliver(property.token, signed(property.token, "whsec_condesa", body))).text(), "duplicate");
  assert.equal(calls.length, 1);
});
