"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ONBOARDING_STEPS } from "@/src/lib/checklist";
import { PAYMENT_METHOD_NAME, PAYMENT_METHOD_TYPE } from "@/src/lib/constants";
import type { PropertyPublic } from "@/src/lib/properties";
import type { ReconciliationRow } from "@/src/lib/reconcile";
import { adminFetch } from "./admin-fetch";

const FIELDS = [
  { key: "name", label: "Property name", required: true },
  { key: "cloudbedsPropertyId", label: "Cloudbeds property ID", required: true },
  { key: "currency", label: "Property currency", required: true },
  { key: "ambossWalletId", label: "Amboss wallet ID", required: true },
  { key: "cloudbedsApiKey", label: "Cloudbeds API key", secret: true },
  { key: "ambossApiKey", label: "Amboss API key", secret: true },
  { key: "ambossWebhookSecret", label: "Amboss webhook secret (whsec_…)", secret: true },
  { key: "paymentMethodName", label: "Payment method name", required: true },
  { key: "paymentMethodType", label: "Cloudbeds method code", required: true },
  { key: "styleId", label: "Checkout style ID (optional)" },
  { key: "successUrl", label: "Success URL (optional)" },
  { key: "returnUrl", label: "Return URL (optional)" },
] as const;

type Draft = Record<(typeof FIELDS)[number]["key"], string>;

const emptyDraft = (): Draft => ({
  name: "",
  cloudbedsPropertyId: "",
  currency: "MXN",
  ambossWalletId: "",
  cloudbedsApiKey: "",
  ambossApiKey: "",
  ambossWebhookSecret: "",
  paymentMethodName: PAYMENT_METHOD_NAME,
  paymentMethodType: PAYMENT_METHOD_TYPE,
  styleId: "",
  successUrl: "",
  returnUrl: "",
});

const draftFrom = (property: PropertyPublic): Draft => ({
  ...emptyDraft(),
  name: property.name,
  cloudbedsPropertyId: property.cloudbedsPropertyId,
  currency: property.currency,
  ambossWalletId: property.ambossWalletId,
  paymentMethodName: property.paymentMethodName,
  paymentMethodType: property.paymentMethodType,
  styleId: property.styleId ?? "",
  successUrl: property.successUrl ?? "",
  returnUrl: property.returnUrl ?? "",
});

export function AdminConsole({ properties, rows }: { properties: PropertyPublic[]; rows: ReconciliationRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [origin, setOrigin] = useState("https://<host>");

  useEffect(() => setOrigin(window.location.origin), []);

  async function run(path: string, method: string, body: unknown, success: (data: Record<string, unknown>) => string) {
    setPending(true);
    setNotice(null);
    const response = await adminFetch(path, { method, body });
    setPending(false);
    if (!response.ok) {
      const reason = response.data.error ?? response.data.outcome;
      setNotice({ ok: false, text: typeof reason === "string" ? reason : `Request failed (${response.status})` });
      return null;
    }
    setNotice({ ok: true, text: success(response.data) });
    router.refresh();
    return response.data;
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const data = await run(editing ? `/api/properties/${editing}` : "/api/properties", editing ? "PATCH" : "POST", draft, () =>
      "Saved. API keys are encrypted on the server and are not shown again.",
    );
    const saved = data?.property as PropertyPublic | undefined;
    if (saved) {
      setEditing(saved.token);
      setDraft(draftFrom(saved));
    }
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <p className="kicker">{PAYMENT_METHOD_NAME}</p>
          <h1>Amboss for Cloudbeds</h1>
          <p className="lede">
            Funds settle directly to each hotel&apos;s own wallet. This app keeps encrypted API credentials only: no wallet keys,
            and no guest names, emails, phone numbers, or card details.
          </p>
        </div>
        <button type="button" className="secondary" onClick={() => void adminFetch("/api/admin/session", { method: "DELETE" }).then(() => window.location.reload())}>
          Lock
        </button>
      </header>

      {notice ? <p className={notice.ok ? "ok" : "error"}>{notice.text}</p> : null}

      <div className="layout">
        <aside className="card">
          <h2>10-minute setup</h2>
          <ol className="steps">
            {ONBOARDING_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </aside>

        <div>
          <section className="card">
            <h2>{editing ? "Edit property" : "Add property"}</h2>
            <form onSubmit={save}>
              <div className="grid">
                {FIELDS.map((field) => (
                  <div key={field.key}>
                    <label htmlFor={field.key}>{field.label}</label>
                    <input
                      id={field.key}
                      type={"secret" in field ? "password" : "text"}
                      autoComplete="off"
                      required={"required" in field && field.required}
                      placeholder={"secret" in field && editing ? "Saved. Leave blank to keep." : undefined}
                      value={draft[field.key]}
                      onChange={(event) => setDraft({ ...draft, [field.key]: event.target.value })}
                    />
                  </div>
                ))}
              </div>
              <div className="actions">
                <button type="submit" disabled={pending}>{editing ? "Save changes" : "Add property"}</button>
                {editing ? (
                  <button type="button" className="secondary" onClick={() => { setEditing(null); setDraft(emptyDraft()); }}>
                    New property
                  </button>
                ) : null}
              </div>
            </form>
          </section>

          <section className="card">
            <h2>Properties</h2>
            {properties.length === 0 ? <p className="note">No properties yet.</p> : null}
            {properties.map((property) => (
              <article key={property.token} className="property">
                <strong>{property.name}</strong>
                <p className="note">
                  {property.currency} · Cloudbeds {property.cloudbedsPropertyId} · last activity{" "}
                  {new Date(property.lastActivityAt).toLocaleDateString()}
                </p>
                <div className="actions">
                  <button type="button" className="secondary" onClick={() => { setEditing(property.token); setDraft(draftFrom(property)); setNotice(null); }}>
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      void run(`/api/properties/${property.token}/test`, "POST", undefined, (data) =>
                        `${String(data.hotelName ?? "Hotel")} responded. Wallet asset ${String(data.walletAsset)} ${
                          data.walletAccepts ? `accepts ${property.currency}` : `cannot take ${property.currency} payments`
                        }. ${data.methodFound ? "Payment method is in Cloudbeds." : "Payment method is missing: use Create method."}`,
                      )
                    }
                  >
                    Test connection
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={pending}
                    onClick={() =>
                      void run(`/api/properties/${property.token}/payment-method`, "POST", undefined, (data) =>
                        data.methodFound ? `${property.paymentMethodName} is ready in Cloudbeds.` : "Cloudbeds accepted the method but does not list it yet.",
                      )
                    }
                  >
                    Create method
                  </button>
                </div>
                <Snippet label="Pay link for email templates" value={`${origin}/cb/${property.token}/[reservation_number]`} />
                <Snippet label="Amboss webhook URL" value={`${origin}/webhooks/amboss/${property.token}`} />
                <Snippet
                  label="Booking Engine Plus script (optional; public on the booking page)"
                  value={`<script src="${origin}/cb/${property.token}/booking-engine.js"></script>`}
                />
                <p className="note">
                  <a href={`/cb/${property.token}`}>Front desk page</a>
                </p>
              </article>
            ))}
          </section>

          <section className="card">
            <h2>Reconciliation</h2>
            <p className="note">Reservation IDs, amounts, and payment IDs only.</p>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Reservation</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Cloudbeds payment</th>
                    <th>Amboss transaction</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={7}>No payments yet.</td>
                    </tr>
                  ) : (
                    rows.map((row) => (
                      <tr key={row.id}>
                        <td>{new Date(row.createdAt).toLocaleString()}</td>
                        <td>{row.reservationId}</td>
                        <td>{row.currency} {row.amount}</td>
                        <td>{row.status}{row.error ? ` — ${row.error}` : ""}</td>
                        <td>{row.cloudbedsPaymentId ?? "—"}</td>
                        <td>{row.ambossTxId ?? "—"}</td>
                        <td>
                          {row.retryable && row.ambossTxId ? (
                            <button
                              type="button"
                              className="danger"
                              disabled={pending}
                              onClick={() => void run(`/api/payments/${row.ambossTxId}/retry`, "POST", undefined, (data) => `Retry: ${String(data.outcome)}.`)}
                            >
                              Retry
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

function Snippet({ label, value }: { label: string; value: string }) {
  return (
    <>
      <p className="note">{label}</p>
      <p className="snippet">{value}</p>
    </>
  );
}
