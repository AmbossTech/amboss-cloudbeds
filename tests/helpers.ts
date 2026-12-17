import { randomBytes } from "node:crypto";

process.env.CREDENTIALS_ENCRYPTION_KEY = randomBytes(32).toString("base64url");
process.env.CONNECTOR_ADMIN_TOKEN = randomBytes(24).toString("base64url");
delete process.env.TRUSTED_IP_HEADER;
delete process.env.TRUSTED_PROXY_HOPS;

export const adminToken = process.env.CONNECTOR_ADMIN_TOKEN;
export const WALLET_A = "5e4b1e2a-9f3c-4a5b-8c7d-1234567890ab";
export const WALLET_B = "8b1c2d3e-4f50-4a6b-9c7d-123456789abc";
export const BTC = { type: "BASE_ASSET", symbol: "BTC", precision: 8 };
export const USDT = { type: "TAPROOT_ASSET", symbol: "USDT", precision: 6 };

export type Call = { url: string; init?: RequestInit };

export async function resetAll(): Promise<void> {
  const { emptyDatabaseForTests } = await import("../src/lib/db");
  const { clearFxCache } = await import("../src/lib/fx");
  const { clearWalletCache } = await import("../src/lib/amboss");
  const { clearLogs } = await import("../src/lib/log");
  const { setHttpClient } = await import("../src/lib/http");
  const { resetRateLimits } = await import("../src/lib/rate-limit");
  clearFxCache();
  clearWalletCache();
  clearLogs();
  resetRateLimits();
  checkoutSeq = 0;
  setHttpClient(async (url) => {
    throw new Error(`unexpected network ${url}`);
  });
  await emptyDatabaseForTests();
}

export async function addProperty(overrides: Record<string, string> = {}) {
  const { createProperty } = await import("../src/lib/properties");
  return createProperty({
    name: overrides.name ?? "Flow Condesa",
    cloudbedsPropertyId: overrides.cloudbedsPropertyId ?? "1001",
    currency: overrides.currency ?? "MXN",
    paymentMethodName: overrides.paymentMethodName ?? "Cash App / Bitcoin / Stablecoins",
    paymentMethodType: overrides.paymentMethodType ?? "cash_app_bitcoin_stablecoins",
    cloudbedsApiKey: overrides.cloudbedsApiKey ?? "cb-test-key-condesa",
    ambossApiKey: overrides.ambossApiKey ?? "amb-test-key-condesa",
    ambossWalletId: overrides.ambossWalletId ?? WALLET_A,
    ambossWebhookSecret: overrides.ambossWebhookSecret ?? "whsec_condesa",
    successUrl: overrides.successUrl ?? null,
    returnUrl: overrides.returnUrl ?? null,
    styleId: overrides.styleId ?? null,
  });
}

export async function mockHttp(handler: (call: Call) => Response | Promise<Response>): Promise<Call[]> {
  const { setHttpClient } = await import("../src/lib/http");
  const calls: Call[] = [];
  setHttpClient(async (url, init) => {
    const call = { url, init };
    calls.push(call);
    return handler(call);
  });
  return calls;
}

export function reservationBody(input: { balance: number; paid: number; suggested: number | string; reservationId?: string }) {
  return {
    success: true,
    data: {
      reservationID: input.reservationId ?? "12345",
      guestName: "Ada Lovelace",
      guestEmail: "ada.lovelace@example.com",
      guestPhone: "+52 55 1234 5678",
      balance: input.balance,
      balanceDetailed: { suggestedDeposit: String(input.suggested), paid: input.paid, subTotal: input.balance },
    },
  };
}

let checkoutSeq = 0;

export const isWalletQuery = (call: Call) => call.url.includes("graphql") && String(call.init?.body).includes("find_one");
export const isCreateReceive = (call: Call) => call.url.includes("graphql") && String(call.init?.body).includes("create_receive");

/** Answers the Amboss wallet lookup with `asset`, and `create_receive` with a fresh hosted checkout. */
export function ambossResponse(call: Call, asset: typeof BTC = BTC): Response {
  if (isWalletQuery(call)) return Response.json({ data: { payment: { wallet: { find_one: { id: WALLET_A, asset } } } } });
  checkoutSeq += 1;
  const id = `chk_${checkoutSeq}`;
  return Response.json({
    data: {
      payment: {
        transaction: { create_receive: { id: `tx_${checkoutSeq}`, status: "PENDING", checkout: { id, url: `https://ambosspay.com/checkout/${id}` } } },
      },
    },
  });
}

/** Cloudbeds reservation, spot rates, and Amboss, for pay-link tests. */
export function payRouter(reservation: ReturnType<typeof reservationBody>, options: { asset?: typeof BTC; spot?: string } = {}) {
  return async (call: Call) => {
    if (call.url.includes("getReservation")) return Response.json(reservation);
    if (call.url.includes("api.coinbase.com")) return Response.json({ data: { amount: options.spot ?? "1500000.00" } });
    if (call.url.includes("coingecko")) return Response.json({ bitcoin: { mxn: 1600000, usd: 100000 } });
    if (call.url.includes("app.amboss.tech/graphql")) return ambossResponse(call, options.asset);
    return new Response(`unmocked ${call.url}`, { status: 500 });
  };
}

export function graphqlInput(call: Call): Record<string, unknown> {
  const body = JSON.parse(String(call.init?.body)) as { variables: { input: Record<string, unknown> } };
  return body.variables.input;
}

export function headerValue(call: Call, name: string): string | null {
  return new Headers(call.init?.headers).get(name);
}

export function formBody(call: Call): URLSearchParams {
  return new URLSearchParams(String(call.init?.body ?? ""));
}
