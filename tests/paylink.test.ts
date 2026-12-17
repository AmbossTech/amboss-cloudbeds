import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../app/cb/[propertyToken]/[reservationId]/route";
import { PAY_LIMIT_PER_PROPERTY, PAY_LIMIT_PER_VISITOR } from "../src/lib/pay";
import {
  addProperty,
  ambossResponse,
  graphqlInput,
  headerValue,
  isCreateReceive,
  payRouter,
  reservationBody,
  resetAll,
  mockHttp,
  USDT,
  WALLET_B,
  type Call,
} from "./helpers";

async function pay(token: string, reservationId: string, options: { amount?: string; ip?: string } = {}) {
  const url = new URL(`http://localhost/cb/${token}/${reservationId}`);
  if (options.amount !== undefined) url.searchParams.set("amount", options.amount);
  const headers = new Headers({ "x-forwarded-for": options.ip ?? "203.0.113.10" });
  return GET(new Request(url, { headers }), { params: Promise.resolve({ propertyToken: token, reservationId }) });
}

const receive = (calls: Call[]) => graphqlInput(calls.filter(isCreateReceive).at(-1)!);

test("MXN deposit becomes exact sats on a BTC wallet and redirects to Amboss", async () => {
  await resetAll();
  const property = await addProperty();
  const calls = await mockHttp(payRouter(reservationBody({ balance: 5000, paid: 0, suggested: "2450.00" })));
  const response = await pay(property.token, "12345");
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "https://ambosspay.com/checkout/chk_1");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const created = calls.find(isCreateReceive)!;
  const input = graphqlInput(created);
  assert.equal(input.amount, "163333");
  assert.equal(input.fiat_amount, undefined);
  assert.equal(input.description, "Reservation #12345 — MXN 2,450.00");
  assert.equal(input.wallet_id, property.ambossWalletId);
  assert.equal(input.expires_in_seconds, 900);
  assert.equal(input.idempotency_key, undefined);
  assert.equal(headerValue(created, "x-api-key"), "amb-test-key-condesa");
  assert.equal(headerValue(created, "apollographql-client-name"), "amboss-cloudbeds");
  assert.deepEqual(JSON.parse(String(input.metadata)), {
    propertyToken: property.token,
    reservationId: "12345",
    propertyId: "1001",
    originalAmount: "2450.00",
    originalCurrency: "MXN",
    chargeKind: "deposit",
  });
});

test("USD is sent as fiat_amount with no spot-rate lookup", async () => {
  await resetAll();
  const property = await addProperty({ currency: "USD", cloudbedsPropertyId: "2002", name: "Flow USD" });
  const calls = await mockHttp(payRouter(reservationBody({ balance: 125, paid: 0, suggested: 0 })));
  assert.equal((await pay(property.token, "88")).status, 302);
  const input = receive(calls);
  assert.deepEqual(input.fiat_amount, { amount: "125.00", currency: "USD" });
  assert.equal(input.amount, undefined);
  assert.equal(input.description, "Reservation #88 — USD 125.00");
  assert.equal(calls.some((call) => /coinbase|coingecko/.test(call.url)), false);
});

test("a USD stablecoin wallet takes USD as fiat_amount with the asset expiry", async () => {
  await resetAll();
  const property = await addProperty({ currency: "USD" });
  const calls = await mockHttp(payRouter(reservationBody({ balance: 40, paid: 0, suggested: 0 }), { asset: USDT }));
  assert.equal((await pay(property.token, "9")).status, 302);
  const input = receive(calls);
  assert.deepEqual(input.fiat_amount, { amount: "40.00", currency: "USD" });
  assert.equal(input.expires_in_seconds, 600);
});

test("a stablecoin wallet is never sent an MXN sats amount", async () => {
  await resetAll();
  const property = await addProperty();
  const calls = await mockHttp(payRouter(reservationBody({ balance: 2450, paid: 0, suggested: 0 }), { asset: USDT }));
  const response = await pay(property.token, "12345");
  assert.equal(response.status, 404);
  assert.match(await response.text(), /not currently payable/);
  assert.equal(calls.some(isCreateReceive), false);
});

test("the open balance is charged once something is paid, and partial amounts stay inside it", async () => {
  await resetAll();
  const property = await addProperty();
  let calls = await mockHttp(payRouter(reservationBody({ balance: 1500, paid: 100, suggested: "500.00" })));
  assert.equal((await pay(property.token, "12345")).status, 302);
  assert.equal(receive(calls).description, "Reservation #12345 — MXN 1,500.00");

  calls = await mockHttp(payRouter(reservationBody({ balance: 2000, paid: 0, suggested: "500.00" })));
  assert.equal((await pay(property.token, "12345", { amount: "1000.00" })).status, 302);
  assert.equal(JSON.parse(String(receive(calls).metadata)).chargeKind, "partial");
});

test("MXN falls back to CoinGecko when Coinbase fails", async () => {
  await resetAll();
  const property = await addProperty();
  const calls = await mockHttp(async (call) => {
    if (call.url.includes("getReservation")) return Response.json(reservationBody({ balance: 2450, paid: 0, suggested: 0 }));
    if (call.url.includes("coinbase")) return new Response("no", { status: 503 });
    if (call.url.includes("coingecko")) return Response.json({ bitcoin: { mxn: 1500000 } });
    if (call.url.includes("graphql")) return ambossResponse(call);
    return new Response("no", { status: 500 });
  });
  assert.equal((await pay(property.token, "12345")).status, 302);
  assert.equal(receive(calls).amount, "163333");
});

test("every visit mints a fresh checkout", async () => {
  await resetAll();
  const property = await addProperty();
  await mockHttp(payRouter(reservationBody({ balance: 100, paid: 0, suggested: 0 })));
  const first = await pay(property.token, "12345");
  const second = await pay(property.token, "12345");
  assert.equal(first.headers.get("location"), "https://ambosspay.com/checkout/chk_1");
  assert.equal(second.headers.get("location"), "https://ambosspay.com/checkout/chk_2");
});

test("paid, unknown, over-balance, and bad-token links all get the same answer", async () => {
  await resetAll();
  const property = await addProperty();
  const bodies: string[] = [];
  const check = async (response: Response) => {
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("location"), null);
    bodies.push(await response.text());
  };

  let calls = await mockHttp(payRouter(reservationBody({ balance: 0, paid: 2450, suggested: "2450.00" })));
  await check(await pay(property.token, "12345"));
  await mockHttp(async () => Response.json({ success: false, message: "Reservation not found" }, { status: 404 }));
  await check(await pay(property.token, "99999"));
  calls = await mockHttp(payRouter(reservationBody({ balance: 2000, paid: 0, suggested: 0 })));
  await check(await pay(property.token, "12345", { amount: "2000.01" }));
  await check(await pay(property.token, "12345", { amount: "0" }));
  await check(await pay(property.token, "12345", { amount: "abc" }));
  await check(await pay("x".repeat(43), "12345"));
  await check(await pay("bad token", "12345"));

  assert.equal(new Set(bodies).size, 1);
  const page = bodies[0]!;
  assert.match(page, /This payment link is not currently payable/);
  assert.match(page, /contact the hotel/);
  assert.doesNotMatch(page, /paid|balance|2,?000|2,?450|not found/i);
  assert.equal(calls.some(isCreateReceive), false);
});

test("a checkout URL outside Amboss is not followed", async () => {
  await resetAll();
  const property = await addProperty({ currency: "USD" });
  await mockHttp(async (call) => {
    if (call.url.includes("getReservation")) return Response.json(reservationBody({ balance: 10, paid: 0, suggested: 0 }));
    if (isCreateReceive(call)) {
      return Response.json({ data: { payment: { transaction: { create_receive: { id: "tx", checkout: { url: "https://evil.example/checkout/1" } } } } } });
    }
    return ambossResponse(call);
  });
  const response = await pay(property.token, "12345");
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("location"), null);
});

test("pay-link limits are per visitor, with a higher ceiling per property", async () => {
  await resetAll();
  const property = await addProperty({ currency: "USD" });
  await mockHttp(payRouter(reservationBody({ balance: 10, paid: 0, suggested: 0 })));
  for (let i = 0; i < PAY_LIMIT_PER_VISITOR; i += 1) assert.equal((await pay(property.token, "1", { ip: "198.51.100.1" })).status, 302);
  assert.equal((await pay(property.token, "1", { ip: "198.51.100.1" })).status, 429);
  assert.equal((await pay(property.token, "1", { ip: "198.51.100.2" })).status, 302);

  let seen = PAY_LIMIT_PER_VISITOR + 1;
  for (let n = 3; seen < PAY_LIMIT_PER_PROPERTY; n += 1, seen += 1) await pay(property.token, "1", { ip: `198.51.100.${n}` });
  assert.equal((await pay(property.token, "1", { ip: "192.0.2.200" })).status, 429);
});

test("a spoofed X-Forwarded-For prefix does not buy a fresh visitor bucket", async () => {
  await resetAll();
  const property = await addProperty({ currency: "USD" });
  await mockHttp(payRouter(reservationBody({ balance: 10, paid: 0, suggested: 0 })));
  for (let i = 0; i < PAY_LIMIT_PER_VISITOR; i += 1) {
    assert.equal((await pay(property.token, "1", { ip: `10.0.0.${i}, 198.51.100.7` })).status, 302);
  }
  assert.equal((await pay(property.token, "1", { ip: "10.9.9.9, 198.51.100.7" })).status, 429);
});

test("a second property uses its own wallet and keys", async () => {
  await resetAll();
  await addProperty();
  const roma = await addProperty({
    name: "Flow Roma",
    cloudbedsPropertyId: "1002",
    cloudbedsApiKey: "cb-test-key-roma",
    ambossApiKey: "amb-test-key-roma",
    ambossWalletId: WALLET_B,
  });
  const calls = await mockHttp(payRouter(reservationBody({ balance: 90, paid: 0, suggested: 0 })));
  assert.equal((await pay(roma.token, "77")).status, 302);
  assert.equal(receive(calls).wallet_id, WALLET_B);
  assert.equal(headerValue(calls.find((call) => call.url.includes("getReservation"))!, "x-api-key"), "cb-test-key-roma");
});
