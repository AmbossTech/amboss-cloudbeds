import {
  AMBOSS_CHECKOUT_ORIGIN,
  AMBOSS_GRAPHQL_URL,
  ASSET_CHECKOUT_TTL_SECONDS,
  BTC_CHECKOUT_TTL_SECONDS,
  RECEIVE_FIAT_CURRENCIES,
} from "./constants";
import { btcSpot } from "./fx";
import { http } from "./http";
import { log } from "./log";
import { fiatToSats, type ChargeKind } from "./money";

export class AmbossError extends Error {}

/** The asset a wallet settles in. BTC wallets are `BASE_ASSET`; stablecoin wallets are Taproot Assets such as USDT. */
export type WalletAsset = { type: string; symbol: string; precision: number };

export function isBtcWallet(asset: WalletAsset): boolean {
  return asset.type === "BASE_ASSET";
}

/**
 * Which property currencies a wallet can be invoiced in.
 * `fiat_amount` (USD only) is accepted by BTC and USD-stablecoin wallets. A raw
 * `amount` is in the wallet asset's base unit, so sats only work for a BTC wallet:
 * every other currency needs one.
 */
export function walletAccepts(asset: WalletAsset, currency: string): boolean {
  if (isBtcWallet(asset)) return true;
  return RECEIVE_FIAT_CURRENCIES.includes(currency) && asset.symbol.toUpperCase().startsWith("USD");
}

async function graphql<T>(apiKey: string, query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await http(AMBOSS_GRAPHQL_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "x-api-key": apiKey,
      "apollographql-client-name": "amboss-cloudbeds",
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json().catch(() => ({}))) as { data?: T; errors?: unknown[] };
  if (!response.ok || body.errors?.length || !body.data) {
    log("amboss_error", { status: response.status, errors: body.errors?.length ?? 0 });
    throw new AmbossError("Amboss request failed");
  }
  return body.data;
}

const WALLET_CACHE_MS = 10 * 60_000;
const walletCache = new Map<string, { asset: WalletAsset; at: number }>();

export function clearWalletCache(): void {
  walletCache.clear();
}

export async function getWalletAsset(apiKey: string, walletId: string): Promise<WalletAsset> {
  const hit = walletCache.get(walletId);
  if (hit && Date.now() - hit.at < WALLET_CACHE_MS) return hit.asset;
  const data = await graphql<{ payment?: { wallet?: { find_one?: { asset?: Partial<WalletAsset> } } } }>(
    apiKey,
    "query Wallet($id: String!) { payment { wallet { find_one(id: $id) { id asset { symbol precision type } } } } }",
    { id: walletId },
  );
  const asset = data.payment?.wallet?.find_one?.asset;
  if (!asset?.type || !asset.symbol || typeof asset.precision !== "number") throw new AmbossError("wallet not found");
  const clean = { type: asset.type, symbol: asset.symbol, precision: asset.precision };
  walletCache.set(walletId, { asset: clean, at: Date.now() });
  return clean;
}

export type CheckoutMetadata = {
  propertyToken: string;
  reservationId: string;
  propertyId: string;
  originalAmount: string;
  originalCurrency: string;
  chargeKind: ChargeKind;
};

const CREATE_RECEIVE = `mutation CreateReceive($input: CreateReceiveTransactionInput!) {
  payment { transaction { create_receive(input: $input) { id status checkout { id url } } } }
}`;

/**
 * Mints a hosted checkout. USD is sent as `fiat_amount`; any other currency is
 * priced here as exact sats from a live spot rate, which needs a BTC wallet.
 * No idempotency key is sent, so every call is a fresh invoice.
 */
export async function createReceive(input: {
  apiKey: string;
  walletId: string;
  asset: WalletAsset;
  description: string;
  metadata: CheckoutMetadata;
  successUrl: string | null;
  returnUrl: string | null;
  styleId: string | null;
}): Promise<{ id: string; url: string }> {
  const { originalAmount: amount, originalCurrency: currency } = input.metadata;
  if (!walletAccepts(input.asset, currency)) throw new AmbossError(`a ${input.asset.symbol} wallet cannot be invoiced in ${currency}`);
  const priced = RECEIVE_FIAT_CURRENCIES.includes(currency)
    ? { fiat_amount: { amount, currency } }
    : { amount: fiatToSats(amount, await btcSpot(currency)) };
  const checkout: Record<string, string> = {};
  if (input.successUrl) checkout.success_url = input.successUrl;
  if (input.returnUrl) checkout.return_url = input.returnUrl;
  if (input.styleId) checkout.style_id = input.styleId;
  const data = await graphql<{
    payment?: { transaction?: { create_receive?: { id?: string; checkout?: { url?: string | null } | null } } };
  }>(input.apiKey, CREATE_RECEIVE, {
    input: {
      wallet_id: input.walletId,
      ...priced,
      description: input.description.slice(0, 640),
      expires_in_seconds: isBtcWallet(input.asset) ? BTC_CHECKOUT_TTL_SECONDS : ASSET_CHECKOUT_TTL_SECONDS,
      metadata: JSON.stringify(input.metadata),
      checkout,
    },
  });
  const created = data.payment?.transaction?.create_receive;
  const url = created?.checkout?.url ?? "";
  if (!created?.id || !isAmbossCheckoutUrl(url)) {
    log("amboss_error", { checkout: false });
    throw new AmbossError("Amboss did not return a hosted checkout");
  }
  return { id: created.id, url };
}

export function isAmbossCheckoutUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === AMBOSS_CHECKOUT_ORIGIN && parsed.pathname.startsWith("/checkout/");
  } catch {
    return false;
  }
}

export function checkoutDescription(reservationId: string, currency: string, groupedAmount: string): string {
  return `Reservation #${reservationId} — ${currency} ${groupedAmount}`;
}
