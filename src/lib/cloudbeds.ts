import { CLOUDBEDS_API_ROOT } from "./constants";
import { http } from "./http";
import { log, scrub } from "./log";
import { extractReservationMoney, type ReservationMoney } from "./money";

export class CloudbedsError extends Error {}

/**
 * Cloudbeds API v1.3. Responses can include guest details; only the fields named
 * below are read, and response bodies are never logged or stored.
 */
async function call(
  apiKey: string,
  endpoint: string,
  init: { query?: Record<string, string>; form?: Record<string, string> },
): Promise<Record<string, unknown>> {
  const url = new URL(`${CLOUDBEDS_API_ROOT}/${endpoint}`);
  for (const [key, value] of Object.entries(init.query ?? {})) url.searchParams.set(key, value);
  const headers = new Headers({ authorization: `Bearer ${apiKey}`, "x-api-key": apiKey, accept: "application/json" });
  if (init.form) headers.set("content-type", "application/x-www-form-urlencoded");
  const response = await http(url.toString(), {
    method: init.form ? "POST" : "GET",
    headers,
    body: init.form ? new URLSearchParams(init.form).toString() : undefined,
  });
  const body = asRecord(await response.json().catch(() => null)) ?? {};
  if (!response.ok || body.success === false) {
    log("cloudbeds_error", { endpoint, status: response.status });
    const message = typeof body.message === "string" ? scrub(body.message).slice(0, 180) : `${endpoint} failed`;
    throw new CloudbedsError(message);
  }
  return body;
}

export async function getReservation(apiKey: string, propertyId: string, reservationId: string): Promise<ReservationMoney> {
  const body = await call(apiKey, "getReservation", { query: { propertyID: propertyId, reservationID: reservationId } });
  const money = extractReservationMoney(body);
  if (!money) throw new CloudbedsError("Cloudbeds did not return a balance");
  return money;
}

export async function getHotelDetails(apiKey: string, propertyId: string): Promise<{ name: string; currency: string | null }> {
  const body = await call(apiKey, "getHotelDetails", { query: { propertyID: propertyId } });
  const data = asRecord(body.data) ?? body;
  const currency = asRecord(data.propertyCurrency);
  return {
    name: text(data.propertyName) ?? "Property",
    currency: text(currency?.currencyCode) ?? text(data.currency),
  };
}

export type PaymentMethod = { method: string; name: string };

/** Custom methods, from whichever of the two list endpoints the account answers. */
export async function listPaymentMethods(apiKey: string, propertyId: string): Promise<PaymentMethod[]> {
  const methods: PaymentMethod[] = [];
  let answered = false;
  for (const endpoint of ["getCustomPaymentMethods", "getPaymentMethods"]) {
    try {
      const body = await call(apiKey, endpoint, { query: { propertyID: propertyId } });
      answered = true;
      const data = body.data;
      const list = Array.isArray(data) ? data : (asRecord(data)?.methods ?? []);
      for (const item of Array.isArray(list) ? list : []) {
        const record = asRecord(item);
        const method = text(record?.method) ?? text(record?.code);
        const name = text(record?.name) ?? text(record?.methodName) ?? method;
        if (method && name) methods.push({ method, name });
      }
    } catch {
      // The other endpoint may answer.
    }
  }
  if (!answered) throw new CloudbedsError("Could not list payment methods");
  return methods;
}

export function methodIsPresent(methods: PaymentMethod[], type: string, name: string): boolean {
  return methods.some((m) => m.method === type || m.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0);
}

export async function postCustomPaymentMethod(apiKey: string, propertyId: string, method: string, methodName: string): Promise<void> {
  await call(apiKey, "postCustomPaymentMethod", { form: { propertyID: propertyId, method, methodName } });
}

/**
 * Adds a folio payment and returns its id when Cloudbeds sends one. A successful
 * response without an id still counts as posted, so it is never posted twice.
 * Reservation status is never changed (no putReservation).
 */
export async function postPayment(input: {
  apiKey: string;
  propertyId: string;
  reservationId: string;
  type: string;
  amount: string;
  description: string;
  isDeposit: boolean;
}): Promise<string | null> {
  const body = await call(input.apiKey, "postPayment", {
    form: {
      propertyID: input.propertyId,
      reservationID: input.reservationId,
      type: input.type,
      amount: input.amount,
      description: input.description,
      isDeposit: input.isDeposit ? "true" : "false",
    },
  });
  const data = asRecord(body.data);
  return text(body.paymentID) ?? text(body.paymentId) ?? text(data?.paymentID) ?? text(data?.paymentId);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}
