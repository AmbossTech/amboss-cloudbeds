import { randomBytes } from "node:crypto";
import { PAYMENT_METHOD_NAME, PAYMENT_METHOD_TYPE, PROPERTY_TOKEN_RE, RESERVATION_ID_RE } from "./constants";
import { decryptString, encryptString } from "./crypto";
import { sql } from "./db";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Everything about a property except its credentials. Safe to send to the admin page. */
export type PropertyPublic = {
  token: string;
  name: string;
  cloudbedsPropertyId: string;
  currency: string;
  paymentMethodName: string;
  paymentMethodType: string;
  ambossWalletId: string;
  styleId: string | null;
  successUrl: string | null;
  returnUrl: string | null;
  lastActivityAt: string;
};

export type PropertyRecord = PropertyPublic & {
  secrets: { cloudbedsApiKey: string; ambossApiKey: string; ambossWebhookSecret: string };
};

export type PropertyInput = {
  name: string;
  cloudbedsPropertyId: string;
  currency: string;
  paymentMethodName: string;
  paymentMethodType: string;
  ambossWalletId: string;
  styleId: string | null;
  successUrl: string | null;
  returnUrl: string | null;
  /**
   * Blank on update keeps the saved value. The webhook secret may be blank on create,
   * because its webhook URL exists only once the property does; webhooks are refused until it is set.
   */
  cloudbedsApiKey: string;
  ambossApiKey: string;
  ambossWebhookSecret: string;
};

export const isPropertyToken = (value: string) => PROPERTY_TOKEN_RE.test(value);
export const isReservationId = (value: string) => RESERVATION_ID_RE.test(value);

/** Reads the admin form body. Returns an error message, or the trimmed input. */
export function parsePropertyInput(body: unknown, mode: "create" | "update"): PropertyInput | string {
  if (typeof body !== "object" || body === null) return "Invalid body";
  const record = body as Record<string, unknown>;
  const field = (key: string) => (typeof record[key] === "string" ? (record[key] as string).trim() : "");
  const optional = (key: string) => field(key) || null;
  const input: PropertyInput = {
    name: field("name"),
    cloudbedsPropertyId: field("cloudbedsPropertyId"),
    currency: field("currency").toUpperCase(),
    paymentMethodName: field("paymentMethodName") || PAYMENT_METHOD_NAME,
    paymentMethodType: field("paymentMethodType") || PAYMENT_METHOD_TYPE,
    ambossWalletId: field("ambossWalletId"),
    styleId: optional("styleId"),
    successUrl: optional("successUrl"),
    returnUrl: optional("returnUrl"),
    cloudbedsApiKey: field("cloudbedsApiKey"),
    ambossApiKey: field("ambossApiKey"),
    ambossWebhookSecret: field("ambossWebhookSecret"),
  };
  if (input.name.length < 1 || input.name.length > 80) return "Property name is required";
  if (!RESERVATION_ID_RE.test(input.cloudbedsPropertyId)) return "Cloudbeds property ID is invalid";
  if (!/^[A-Z]{3}$/.test(input.currency)) return "Currency must be a 3-letter code";
  if (input.paymentMethodName.length > 80) return "Payment method name is too long";
  if (!/^[A-Za-z0-9_]{1,64}$/.test(input.paymentMethodType)) return "Cloudbeds method code can use letters, digits, and underscores only";
  if (!UUID_RE.test(input.ambossWalletId)) return "Amboss wallet ID must be a UUID";
  if (input.styleId && !UUID_RE.test(input.styleId)) return "Checkout style ID must be a UUID";
  for (const url of [input.successUrl, input.returnUrl]) {
    if (url && !isPlainHttps(url)) return "Success and return URLs must be https links";
  }
  if (mode === "create" && (!input.cloudbedsApiKey || !input.ambossApiKey)) {
    return "Cloudbeds API key and Amboss API key are required";
  }
  return input;
}

function isPlainHttps(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

const PUBLIC_COLUMNS = `token, name, cloudbeds_property_id, currency, payment_method_name, payment_method_type,
  amboss_wallet_id, style_id, success_url, return_url, last_activity_at`;

type Row = {
  token: string;
  name: string;
  cloudbeds_property_id: string;
  currency: string;
  payment_method_name: string;
  payment_method_type: string;
  amboss_wallet_id: string;
  style_id: string | null;
  success_url: string | null;
  return_url: string | null;
  last_activity_at: string | Date;
};

type SecretRow = Row & {
  cloudbeds_api_key_ciphertext: string;
  cloudbeds_api_key_iv: string;
  amboss_api_key_ciphertext: string;
  amboss_api_key_iv: string;
  amboss_webhook_secret_ciphertext: string;
  amboss_webhook_secret_iv: string;
};

function toPublic(row: Row): PropertyPublic {
  return {
    token: row.token,
    name: row.name,
    cloudbedsPropertyId: row.cloudbeds_property_id,
    currency: row.currency.trim(),
    paymentMethodName: row.payment_method_name,
    paymentMethodType: row.payment_method_type,
    ambossWalletId: row.amboss_wallet_id,
    styleId: row.style_id,
    successUrl: row.success_url,
    returnUrl: row.return_url,
    lastActivityAt: new Date(row.last_activity_at).toISOString(),
  };
}

function seal(value: string): [string, string] {
  const { ciphertext, iv } = encryptString(value);
  return [ciphertext, iv];
}

/** [ciphertext, iv] for a new secret, or [null, null] to keep the saved one. */
const sealed = (value: string): [string | null, string | null] => (value ? seal(value) : [null, null]);

export async function createProperty(input: PropertyInput): Promise<PropertyPublic> {
  const token = randomBytes(32).toString("base64url");
  await sql(
    `insert into properties (
      token, name, cloudbeds_property_id, currency, payment_method_name, payment_method_type,
      amboss_wallet_id, style_id, success_url, return_url,
      cloudbeds_api_key_ciphertext, cloudbeds_api_key_iv,
      amboss_api_key_ciphertext, amboss_api_key_iv,
      amboss_webhook_secret_ciphertext, amboss_webhook_secret_iv
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [token, ...settings(input), ...seal(input.cloudbedsApiKey), ...seal(input.ambossApiKey), ...seal(input.ambossWebhookSecret)],
  );
  return (await getPublicProperty(token))!;
}

export async function updateProperty(token: string, input: PropertyInput): Promise<PropertyPublic | null> {
  const rows = await sql<{ token: string }>(
    `update properties set
      name = $2, cloudbeds_property_id = $3, currency = $4, payment_method_name = $5, payment_method_type = $6,
      amboss_wallet_id = $7, style_id = $8, success_url = $9, return_url = $10,
      cloudbeds_api_key_ciphertext = coalesce($11, cloudbeds_api_key_ciphertext),
      cloudbeds_api_key_iv = coalesce($12, cloudbeds_api_key_iv),
      amboss_api_key_ciphertext = coalesce($13, amboss_api_key_ciphertext),
      amboss_api_key_iv = coalesce($14, amboss_api_key_iv),
      amboss_webhook_secret_ciphertext = coalesce($15, amboss_webhook_secret_ciphertext),
      amboss_webhook_secret_iv = coalesce($16, amboss_webhook_secret_iv),
      updated_at = now()
    where token = $1
    returning token`,
    [token, ...settings(input), ...sealed(input.cloudbedsApiKey), ...sealed(input.ambossApiKey), ...sealed(input.ambossWebhookSecret)],
  );
  return rows.length ? getPublicProperty(token) : null;
}

function settings(input: PropertyInput): unknown[] {
  return [
    input.name,
    input.cloudbedsPropertyId,
    input.currency,
    input.paymentMethodName,
    input.paymentMethodType,
    input.ambossWalletId,
    input.styleId,
    input.successUrl,
    input.returnUrl,
  ];
}

/** The property with decrypted credentials, for server-side calls only. */
export async function getProperty(token: string): Promise<PropertyRecord | null> {
  if (!isPropertyToken(token)) return null;
  const [row] = await sql<SecretRow>("select * from properties where token = $1", [token]);
  if (!row) return null;
  return {
    ...toPublic(row),
    secrets: {
      cloudbedsApiKey: decryptString(row.cloudbeds_api_key_ciphertext, row.cloudbeds_api_key_iv),
      ambossApiKey: decryptString(row.amboss_api_key_ciphertext, row.amboss_api_key_iv),
      ambossWebhookSecret: decryptString(row.amboss_webhook_secret_ciphertext, row.amboss_webhook_secret_iv),
    },
  };
}

export async function getPublicProperty(token: string): Promise<PropertyPublic | null> {
  if (!isPropertyToken(token)) return null;
  const [row] = await sql<Row>(`select ${PUBLIC_COLUMNS} from properties where token = $1`, [token]);
  return row ? toPublic(row) : null;
}

export async function listProperties(): Promise<PropertyPublic[]> {
  return (await sql<Row>(`select ${PUBLIC_COLUMNS} from properties order by created_at asc`)).map(toPublic);
}

export async function touchProperty(token: string): Promise<void> {
  await sql("update properties set last_activity_at = now() where token = $1", [token]);
}

export async function idlePropertyTokens(): Promise<string[]> {
  const rows = await sql<{ token: string }>(
    "select token from properties where last_activity_at < now() - interval '7 days' order by last_activity_at asc",
  );
  return rows.map((row) => row.token);
}
