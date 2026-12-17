/** Shown in the booking engine, the Cloudbeds folio, the admin page, and the setup checklist. */
export const PAYMENT_METHOD_NAME = "Cash App / Bitcoin / Stablecoins";

/** Cloudbeds `postPayment` `type` and `postCustomPaymentMethod` `method`. Cloudbeds codes cannot contain spaces. */
export const PAYMENT_METHOD_TYPE = "cash_app_bitcoin_stablecoins";

/** Fiat currencies Amboss `create_receive` accepts as `fiat_amount`. */
export const RECEIVE_FIAT_CURRENCIES: readonly string[] = ["USD"];

/** BTC invoices may last up to 24h. Asset (stablecoin) invoices are capped at 10 minutes by Amboss. */
export const BTC_CHECKOUT_TTL_SECONDS = 15 * 60;
export const ASSET_CHECKOUT_TTL_SECONDS = 10 * 60;

export const AMBOSS_GRAPHQL_URL = "https://app.amboss.tech/graphql";
export const AMBOSS_CHECKOUT_ORIGIN = "https://ambosspay.com";
export const CLOUDBEDS_API_ROOT = "https://api.cloudbeds.com/api/v1.3";

export const RESERVATION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const PROPERTY_TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;
