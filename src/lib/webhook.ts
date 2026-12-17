import { createHmac, timingSafeEqual } from "node:crypto";
import { RESERVATION_ID_RE } from "./constants";
import type { CheckoutMetadata } from "./amboss";

const TOLERANCE_SECONDS = 300;
/** Verified deliveries per property per minute. Only signed requests count against it. */
export const WEBHOOK_LIMIT_PER_PROPERTY = 120;
/** Failed signature or unknown-endpoint attempts per caller per minute, before that caller is refused. */
export const WEBHOOK_INVALID_LIMIT_PER_IP = 20;

/** The parts of an Amboss `payment.*` envelope this connector reads. */
export type AmbossEvent = {
  id: string;
  event_type: string;
  data: { id: string | null; direction: string | null; metadata: unknown };
};

/** Hex HMAC-SHA256 of `${timestamp}.${rawBody}`, keyed with the endpoint's `whsec_…` secret as-is. */
export function signWebhook(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

/** Verifies like Amboss's SDK: signature first (401), then timestamp tolerance and JSON (400). */
export function verifyWebhook(input: {
  secret: string;
  signature: string | null;
  timestamp: string | null;
  rawBody: string;
  nowMs?: number;
}): { ok: true; event: AmbossEvent } | { ok: false; status: 400 | 401; reason: string } {
  if (!input.secret) return { ok: false, status: 401, reason: "webhook secret not configured" };
  if (!input.signature || !input.timestamp) return { ok: false, status: 400, reason: "missing headers" };
  if (!/^\d+$/.test(input.timestamp) || !/^[0-9a-f]{64}$/i.test(input.signature)) {
    return { ok: false, status: 401, reason: "invalid signature" };
  }
  const expected = Buffer.from(signWebhook(input.secret, input.timestamp, input.rawBody), "hex");
  if (!timingSafeEqual(Buffer.from(input.signature, "hex"), expected)) {
    return { ok: false, status: 401, reason: "invalid signature" };
  }
  const now = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (Math.abs(now - Number(input.timestamp)) > TOLERANCE_SECONDS) {
    return { ok: false, status: 400, reason: "timestamp out of range" };
  }
  try {
    const event = asEvent(JSON.parse(input.rawBody));
    return event ? { ok: true, event } : { ok: false, status: 400, reason: "invalid event" };
  } catch {
    return { ok: false, status: 400, reason: "invalid json" };
  }
}

function asEvent(value: unknown): AmbossEvent | null {
  const record = asRecord(value);
  const data = asRecord(record?.data);
  if (!record || !data || typeof record.id !== "string" || !record.id || typeof record.event_type !== "string") return null;
  return {
    id: record.id.slice(0, 200),
    event_type: record.event_type,
    data: {
      id: typeof data.id === "string" && data.id ? data.id.slice(0, 128) : null,
      direction: typeof data.direction === "string" ? data.direction : null,
      metadata: data.metadata,
    },
  };
}

/**
 * The metadata this connector put on the checkout. Amboss returns it as an object
 * (a JSON string is accepted too). `null` means the payment was not made through
 * this connector.
 */
export function readCheckoutMetadata(value: unknown): CheckoutMetadata | null {
  let record = asRecord(value);
  if (!record && typeof value === "string") {
    try {
      record = asRecord(JSON.parse(value));
    } catch {
      return null;
    }
  }
  if (!record) return null;
  const read = (key: string) => (typeof record[key] === "string" ? (record[key] as string).trim() : "");
  const metadata: CheckoutMetadata = {
    propertyToken: read("propertyToken"),
    reservationId: read("reservationId"),
    propertyId: read("propertyId"),
    originalAmount: read("originalAmount"),
    originalCurrency: read("originalCurrency"),
    chargeKind: record.chargeKind === "deposit" || record.chargeKind === "partial" ? record.chargeKind : "balance",
  };
  if (!metadata.propertyToken || !metadata.propertyId) return null;
  if (!RESERVATION_ID_RE.test(metadata.reservationId)) return null;
  if (!/^\d+\.\d{2}$/.test(metadata.originalAmount) || !/^[A-Z]{3}$/.test(metadata.originalCurrency)) return null;
  return metadata;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
