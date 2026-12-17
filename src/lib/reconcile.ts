import { postPayment } from "./cloudbeds";
import { sql, withTransaction, type Sql } from "./db";
import { log, scrub } from "./log";
import { getProperty, touchProperty, type PropertyRecord } from "./properties";
import { readCheckoutMetadata, type AmbossEvent } from "./webhook";

/**
 * Amboss retries 408, 429, and 5xx, and treats other 4xx as permanent. 2xx is
 * returned only once the outcome is stored.
 */
export type Outcome = { http: 200 | 404 | 409 | 422 | 502 | 503; outcome: string };

type LogEntry = {
  propertyToken: string;
  reservationId: string;
  ambossTxId: string | null;
  eventId: string | null;
  cloudbedsPaymentId?: string | null;
  amount: string;
  currency: string;
  status: "posted" | "failed" | "duplicate" | "rejected";
  error?: string | null;
};

/** A verified Amboss event for `property`. Posts at most one Cloudbeds payment per Amboss transaction. */
export async function handleAmbossEvent(property: PropertyRecord, event: AmbossEvent): Promise<Outcome> {
  if (event.event_type !== "payment.completed" || event.data.direction !== "receive") {
    return { http: 200, outcome: "ignored" };
  }
  const metadata = readCheckoutMetadata(event.data.metadata);
  // Payments into the same wallet that did not start from a pay link.
  if (!metadata) return { http: 200, outcome: "ignored" };
  const txId = event.data.id;
  const entry = {
    propertyToken: property.token,
    reservationId: metadata.reservationId,
    ambossTxId: txId,
    eventId: event.id,
    amount: metadata.originalAmount,
    currency: metadata.originalCurrency,
  };
  const problem = !txId
    ? "missing transaction id"
    : metadata.propertyToken !== property.token || metadata.propertyId !== property.cloudbedsPropertyId
      ? "property mismatch"
      : metadata.originalCurrency !== property.currency
        ? `paid in ${metadata.originalCurrency}, property is ${property.currency}`
        : null;
  if (problem || !txId) {
    await writeLog({ ...entry, status: "rejected", error: problem });
    log("webhook_rejected", { propertyId: property.cloudbedsPropertyId, reason: problem });
    return { http: problem === "property mismatch" ? 409 : 422, outcome: "rejected" };
  }

  const claim = await withTransaction(async (q) => {
    const inserted = await q(
      `insert into amboss_tx_claims (
         amboss_tx_id, event_id, property_token, reservation_id, property_id, amount, currency, charge_kind, status
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,'posting')
       on conflict do nothing
       returning amboss_tx_id`,
      [txId, event.id, property.token, metadata.reservationId, metadata.propertyId, metadata.originalAmount, metadata.originalCurrency, metadata.chargeKind],
    );
    return inserted.length ? "ready" : takeClaim(q, txId);
  });
  if (claim === "duplicate" || claim === "missing") {
    await writeLog({ ...entry, status: "duplicate" });
    return { http: 200, outcome: "duplicate" };
  }
  if (claim === "busy") return { http: 503, outcome: "in_progress" };
  return postClaim(property, txId);
}

/** Admin retry of a payment whose Cloudbeds post failed. */
export async function retryPayment(ambossTxId: string): Promise<Outcome> {
  const [row] = await sql<{ property_token: string }>("select property_token from amboss_tx_claims where amboss_tx_id = $1", [ambossTxId]);
  const property = row ? await getProperty(row.property_token) : null;
  if (!property) return { http: 404, outcome: "not_found" };
  const claim = await withTransaction((q) => takeClaim(q, ambossTxId));
  if (claim === "missing") return { http: 404, outcome: "not_found" };
  if (claim === "duplicate") return { http: 200, outcome: "duplicate" };
  if (claim === "busy") return { http: 503, outcome: "in_progress" };
  return postClaim(property, ambossTxId);
}

/**
 * Locks an existing claim. A posted claim is a duplicate; a claim another request
 * started under 30 seconds ago is busy; a failed or abandoned one is taken over.
 */
async function takeClaim(q: Sql, txId: string): Promise<"ready" | "duplicate" | "busy" | "missing"> {
  const [row] = await q<{ status: string; fresh: unknown }>(
    `select status, updated_at > now() - interval '30 seconds' as fresh
     from amboss_tx_claims where amboss_tx_id = $1 for update`,
    [txId],
  );
  if (!row) return "missing";
  if (row.status === "posted") return "duplicate";
  if (row.status === "posting" && (row.fresh === true || row.fresh === "t")) return "busy";
  await q("update amboss_tx_claims set status = 'posting', error = null, updated_at = now() where amboss_tx_id = $1", [txId]);
  return "ready";
}

async function postClaim(property: PropertyRecord, txId: string): Promise<Outcome> {
  const [claim] = await sql<{
    event_id: string;
    reservation_id: string;
    property_id: string;
    amount: string;
    currency: string;
    charge_kind: string;
  }>("select event_id, reservation_id, property_id, amount, currency, charge_kind from amboss_tx_claims where amboss_tx_id = $1", [txId]);
  if (!claim) return { http: 404, outcome: "not_found" };
  const entry = {
    propertyToken: property.token,
    reservationId: claim.reservation_id,
    ambossTxId: txId,
    eventId: claim.event_id,
    amount: claim.amount,
    currency: claim.currency,
  };
  try {
    const paymentId = await postPayment({
      apiKey: property.secrets.cloudbedsApiKey,
      propertyId: claim.property_id,
      reservationId: claim.reservation_id,
      type: property.paymentMethodType,
      amount: claim.amount,
      description: txId,
      isDeposit: claim.charge_kind === "deposit",
    });
    await sql("update amboss_tx_claims set status = 'posted', cloudbeds_payment_id = $2, error = null, updated_at = now() where amboss_tx_id = $1", [
      txId,
      paymentId,
    ]);
    await writeLog({ ...entry, status: "posted", cloudbedsPaymentId: paymentId });
    await touchProperty(property.token);
    return { http: 200, outcome: "posted" };
  } catch (error) {
    const message = scrub(error instanceof Error ? error.message : "Cloudbeds post failed").slice(0, 180);
    await sql("update amboss_tx_claims set status = 'failed', error = $2, updated_at = now() where amboss_tx_id = $1", [txId, message]);
    await writeLog({ ...entry, status: "failed", error: message });
    log("cloudbeds_post_failed", { propertyId: property.cloudbedsPropertyId });
    return { http: 502, outcome: "cloudbeds_failed" };
  }
}

async function writeLog(entry: LogEntry): Promise<void> {
  await sql(
    `insert into reconciliation_log (
      property_token, reservation_id, amboss_tx_id, event_id, cloudbeds_payment_id, amount, currency, status, error
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      entry.propertyToken,
      entry.reservationId,
      entry.ambossTxId,
      entry.eventId,
      entry.cloudbedsPaymentId ?? null,
      entry.amount,
      entry.currency,
      entry.status,
      entry.error ?? null,
    ],
  );
}

export type ReconciliationRow = {
  id: string;
  createdAt: string;
  propertyToken: string;
  reservationId: string;
  ambossTxId: string | null;
  cloudbedsPaymentId: string | null;
  amount: string;
  currency: string;
  status: string;
  error: string | null;
  /** Whether the Amboss transaction is still unposted, so a retry can post it. */
  retryable: boolean;
};

export async function listReconciliation(limit = 100): Promise<ReconciliationRow[]> {
  const rows = await sql<{
    id: string | number;
    created_at: string | Date;
    property_token: string;
    reservation_id: string;
    amboss_tx_id: string | null;
    cloudbeds_payment_id: string | null;
    amount: string;
    currency: string;
    status: string;
    error: string | null;
    claim_status: string | null;
  }>(
    `select l.id, l.created_at, l.property_token, l.reservation_id, l.amboss_tx_id, l.cloudbeds_payment_id,
            l.amount, l.currency, l.status, l.error, c.status as claim_status
     from reconciliation_log l left join amboss_tx_claims c on c.amboss_tx_id = l.amboss_tx_id
     order by l.id desc limit $1`,
    [limit],
  );
  return rows.map((row) => ({
    id: String(row.id),
    createdAt: new Date(row.created_at).toISOString(),
    propertyToken: row.property_token,
    reservationId: row.reservation_id,
    ambossTxId: row.amboss_tx_id,
    cloudbedsPaymentId: row.cloudbeds_payment_id,
    amount: row.amount,
    currency: row.currency.trim(),
    status: row.status,
    error: row.error,
    retryable: row.status === "failed" && row.claim_status === "failed",
  }));
}
