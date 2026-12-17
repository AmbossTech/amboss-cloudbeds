import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { POST as login } from "../app/api/admin/session/route";
import { POST as createPropertyRoute } from "../app/api/properties/route";
import { POST as createMethod } from "../app/api/properties/[token]/payment-method/route";
import { GET as bookingEngine } from "../app/cb/[propertyToken]/booking-engine.js/route";
import { GET as pay } from "../app/cb/[propertyToken]/[reservationId]/route";
import { POST as webhook } from "../app/webhooks/amboss/[propertyToken]/route";
import { hasAdminSession } from "../src/lib/admin-auth";
import { sql } from "../src/lib/db";
import { runKeepAlive } from "../src/lib/keepalive";
import { recentLogs, scrub } from "../src/lib/log";
import { signWebhook } from "../src/lib/webhook";
import { addProperty, adminToken, formBody, payRouter, reservationBody, resetAll, mockHttp, WALLET_A, WALLET_B } from "./helpers";

const GUEST = ["ada.lovelace@example.com", "Ada Lovelace", "+52 55 1234 5678"];

test("guest identity is never stored or logged", async () => {
  await resetAll();
  const property = await addProperty();
  const router = payRouter(reservationBody({ balance: 2450, paid: 0, suggested: "2450.00" }));
  await mockHttp(async (call) => (call.url.includes("postPayment") ? Response.json({ success: true, paymentID: "pay_1" }) : router(call)));
  const response = await pay(new Request(`http://localhost/cb/${property.token}/12345`), {
    params: Promise.resolve({ propertyToken: property.token, reservationId: "12345" }),
  });
  assert.equal(response.status, 302);

  const raw = JSON.stringify({
    id: "payment.completed:tx_pii",
    event_type: "payment.completed",
    data: {
      id: "tx_pii",
      direction: "receive",
      description: `paid by ${GUEST[0]}`,
      metadata: { propertyToken: property.token, reservationId: "12345", propertyId: "1001", originalAmount: "2450.00", originalCurrency: "MXN", chargeKind: "deposit" },
    },
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const posted = await webhook(
    new Request(`http://localhost/webhooks/amboss/${property.token}`, {
      method: "POST",
      headers: { "x-webhook-signature": signWebhook("whsec_condesa", timestamp, raw), "x-webhook-timestamp": timestamp },
      body: raw,
    }),
    { params: Promise.resolve({ propertyToken: property.token }) },
  );
  assert.equal(posted.status, 200);

  for (const table of ["properties", "amboss_tx_claims", "reconciliation_log"]) {
    const dumped = JSON.stringify(await sql(`select * from ${table}`));
    for (const value of GUEST) assert.equal(dumped.includes(value), false, `${table} holds ${value}`);
  }
  const logs = recentLogs().join("\n");
  for (const value of GUEST) assert.equal(logs.includes(value), false);
  const [stored] = await sql<{ cloudbeds_api_key_ciphertext: string }>("select cloudbeds_api_key_ciphertext from properties");
  assert.equal(stored!.cloudbeds_api_key_ciphertext.includes("cb-test-key-condesa"), false);

  const blocked = /email|phone|guest|passport|first_name|last_name|birth|address|card|seed|mnemonic|macaroon|private_key/;
  const columns = await sql<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'public'");
  assert.ok(columns.length > 5);
  for (const { column_name } of columns) assert.equal(blocked.test(column_name), false, column_name);
  for (const file of await readdir("migrations")) {
    assert.equal(blocked.test(await readFile(`migrations/${file}`, "utf8")), false, file);
  }
  assert.equal(scrub("from ada@example.com +52 55 1234 5678 on 2026-12-17"), "from [redacted] [redacted] on 2026-12-17");
});

test("booking engine script registers the method and links to the pay link", async () => {
  await resetAll();
  const property = await addProperty();
  const response = await bookingEngine(new Request("http://localhost/booking-engine.js"), { params: Promise.resolve({ propertyToken: property.token }) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /javascript/);
  const body = await response.text();
  assert.match(body, /"Cash App \/ Bitcoin \/ Stablecoins"/);
  assert.match(body, /"cash-app-bitcoin-stablecoins"/);
  assert.match(body, /custom-payment-option-change/);
  assert.match(body, /reservation-created/);
  assert.ok(body.includes(JSON.stringify(property.token)));
  const missing = await bookingEngine(new Request("http://localhost/x"), { params: Promise.resolve({ propertyToken: "z".repeat(43) }) });
  assert.equal(missing.status, 404);
});

function adminRequest(path: string, init: { body?: unknown; headers?: Record<string, string> } = {}) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

const newProperty = {
  name: "Flow Juárez",
  cloudbedsPropertyId: "1003",
  currency: "mxn",
  ambossWalletId: WALLET_A,
  cloudbedsApiKey: "cb-should-not-echo",
  ambossApiKey: "amb-should-not-echo",
  ambossWebhookSecret: "whsec_should-not-echo",
};

test("the admin API needs CONNECTOR_ADMIN_TOKEN and never echoes credentials", async () => {
  await resetAll();
  assert.equal((await createPropertyRoute(adminRequest("/api/properties", { body: newProperty }))).status, 401);
  const wrong = await createPropertyRoute(adminRequest("/api/properties", { body: newProperty, headers: { authorization: "Bearer nope" } }));
  assert.equal(wrong.status, 401);

  const created = await createPropertyRoute(adminRequest("/api/properties", { body: newProperty, headers: { authorization: `Bearer ${adminToken}` } }));
  assert.equal(created.status, 201);
  const payload = await created.text();
  for (const secret of ["cb-should-not-echo", "amb-should-not-echo", "whsec_should-not-echo"]) assert.equal(payload.includes(secret), false);
  const { property } = JSON.parse(payload) as { property: { currency: string; paymentMethodName: string; paymentMethodType: string } };
  assert.equal(property.currency, "MXN");
  assert.equal(property.paymentMethodName, "Cash App / Bitcoin / Stablecoins");
  assert.equal(property.paymentMethodType, "cash_app_bitcoin_stablecoins");

  const invalid = await createPropertyRoute(
    adminRequest("/api/properties", { body: { ...newProperty, ambossWalletId: "not-a-uuid" }, headers: { authorization: `Bearer ${adminToken}` } }),
  );
  assert.equal(invalid.status, 400);
});

test("cookie sessions need same-origin requests with the admin header", async () => {
  await resetAll();
  const noHeader = await login(adminRequest("/api/admin/session", { body: { token: adminToken } }));
  assert.equal(noHeader.status, 403);
  const badToken = await login(adminRequest("/api/admin/session", { body: { token: "guess" }, headers: { "x-admin-request": "1" } }));
  assert.equal(badToken.status, 401);
  const ok = await login(adminRequest("/api/admin/session", { body: { token: adminToken }, headers: { "x-admin-request": "1", "sec-fetch-site": "same-origin" } }));
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get("set-cookie") ?? "";
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const session = cookie.split(";")[0]!;
  assert.equal(hasAdminSession(session), true);
  assert.equal(hasAdminSession(session.replace(/.$/, (c) => (c === "A" ? "B" : "A"))), false);

  const crossSite = await createPropertyRoute(
    adminRequest("/api/properties", { body: newProperty, headers: { cookie: session, "x-admin-request": "1", "sec-fetch-site": "cross-site" } }),
  );
  assert.equal(crossSite.status, 403);
  const formPost = await createPropertyRoute(adminRequest("/api/properties", { body: newProperty, headers: { cookie: session } }));
  assert.equal(formPost.status, 403);
  const sameOrigin = await createPropertyRoute(
    adminRequest("/api/properties", { body: newProperty, headers: { cookie: session, "x-admin-request": "1", "sec-fetch-site": "same-origin" } }),
  );
  assert.equal(sameOrigin.status, 201);
});

test("login attempts are limited per caller", async () => {
  await resetAll();
  const attempt = (ip: string) =>
    login(adminRequest("/api/admin/session", { body: { token: "guess" }, headers: { "x-admin-request": "1", "x-forwarded-for": ip } }));
  for (let i = 0; i < 10; i += 1) assert.equal((await attempt("198.51.100.4")).status, 401);
  assert.equal((await attempt("198.51.100.4")).status, 429);
  assert.equal((await attempt("198.51.100.5")).status, 401);
});

test("an unset admin token disables the admin API", async () => {
  await resetAll();
  const saved = process.env.CONNECTOR_ADMIN_TOKEN;
  process.env.CONNECTOR_ADMIN_TOKEN = "";
  try {
    const response = await createPropertyRoute(adminRequest("/api/properties", { body: newProperty, headers: { authorization: "Bearer " } }));
    assert.equal(response.status, 503);
    assert.equal(hasAdminSession("connector_admin=v1.9999999999.x"), false);
  } finally {
    process.env.CONNECTOR_ADMIN_TOKEN = saved;
  }
});

test("Create method adds Cash App / Bitcoin / Stablecoins once", async () => {
  await resetAll();
  const property = await addProperty();
  let created = false;
  const calls = await mockHttp(async (call) => {
    if (call.url.includes("postCustomPaymentMethod")) {
      created = true;
      return Response.json({ success: true });
    }
    if (call.url.includes("getCustomPaymentMethods")) {
      return Response.json({ success: true, data: created ? [{ method: "cash_app_bitcoin_stablecoins", name: "Cash App / Bitcoin / Stablecoins" }] : [] });
    }
    return Response.json({ success: false }, { status: 404 });
  });
  const run = () =>
    createMethod(adminRequest(`/api/properties/${property.token}/payment-method`, { headers: { authorization: `Bearer ${adminToken}` } }), {
      params: Promise.resolve({ token: property.token }),
    });
  assert.deepEqual(await (await run()).json(), { ok: true, methodFound: true });
  assert.deepEqual(await (await run()).json(), { ok: true, methodFound: true });
  const posts = calls.filter((call) => call.url.includes("postCustomPaymentMethod"));
  assert.equal(posts.length, 1);
  assert.equal(formBody(posts[0]!).get("method"), "cash_app_bitcoin_stablecoins");
  assert.equal(formBody(posts[0]!).get("methodName"), "Cash App / Bitcoin / Stablecoins");
});

test("keep-alive reads hotel details only for properties idle for 7 days", async () => {
  await resetAll();
  const idle = await addProperty({ name: "Idle", cloudbedsPropertyId: "1004", cloudbedsApiKey: "cb-idle" });
  await addProperty({ name: "Fresh", cloudbedsPropertyId: "1005", ambossWalletId: WALLET_B });
  await sql("update properties set last_activity_at = now() - interval '8 days' where token = $1", [idle.token]);
  const calls = await mockHttp(async (call) =>
    call.url.includes("getHotelDetails")
      ? Response.json({ success: true, data: { propertyName: "Idle", propertyCurrency: { currencyCode: "MXN" } } })
      : new Response("no", { status: 500 }),
  );
  assert.deepEqual(await runKeepAlive(), { checked: 1, refreshed: 1 });
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /getHotelDetails\?propertyID=1004/);
  assert.deepEqual(await runKeepAlive(), { checked: 0, refreshed: 0 });
});
