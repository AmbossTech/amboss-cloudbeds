/** Parses a decimal string into an integer with `scale` fractional digits, rounding half up. */
export function parseDecimal(value: string, scale: number): bigint | null {
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return null;
  const frac = match[3] ?? "";
  let scaled = BigInt(match[2]!) * 10n ** BigInt(scale) + BigInt((frac + "0".repeat(scale)).slice(0, scale) || "0");
  if ((frac[scale] ?? "0") >= "5") scaled += 1n;
  return match[1] === "-" ? -scaled : scaled;
}

export function toCents(value: string): bigint | null {
  return parseDecimal(value, 2);
}

function moneyToCents(value: unknown): bigint | null {
  if (typeof value === "number" && Number.isFinite(value)) return toCents(value.toFixed(2));
  if (typeof value === "string" && value.trim() !== "") return toCents(value);
  return null;
}

/** `2450.00` for APIs, or `2,450.00` for guest-facing copy. */
export function formatCents(cents: bigint, grouped = false): string {
  const abs = cents < 0n ? -cents : cents;
  let whole = (abs / 100n).toString();
  if (grouped) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0n ? "-" : ""}${whole}.${(abs % 100n).toString().padStart(2, "0")}`;
}

/** Exact integer sats for a fiat amount at a BTC price quoted in the same fiat. */
export function fiatToSats(amount: string, btcPrice: string): string {
  const amountMicro = parseDecimal(amount, 6);
  const priceMicro = parseDecimal(btcPrice, 6);
  if (amountMicro === null || priceMicro === null || amountMicro <= 0n || priceMicro <= 0n) {
    throw new Error("exchange rate or amount is not a positive number");
  }
  const sats = (amountMicro * 100_000_000n + priceMicro / 2n) / priceMicro;
  if (sats < 1n) throw new Error("amount converts to less than 1 sat");
  return sats.toString();
}

export type ReservationMoney = { balance: bigint; paid: bigint; suggestedDeposit: bigint };

/** Reads only the balance figures from a Cloudbeds reservation. Guest fields are never copied. */
export function extractReservationMoney(payload: unknown): ReservationMoney | null {
  const root = asRecord(payload);
  const data = asRecord(root?.data) ?? root;
  if (!data) return null;
  const detailed = asRecord(data.balanceDetailed);
  const balance = moneyToCents(data.balance);
  const paid = moneyToCents(detailed?.paid ?? data.paid);
  const suggestedDeposit = moneyToCents(detailed?.suggestedDeposit ?? data.suggestedDeposit ?? "0");
  if (balance === null || paid === null || suggestedDeposit === null) return null;
  return { balance, paid, suggestedDeposit };
}

export type ChargeKind = "deposit" | "balance" | "partial";
export type ChargeDecision = { type: "none" } | { type: "charge"; cents: bigint; kind: ChargeKind };

/**
 * Deposit when one is suggested and nothing is paid yet, otherwise the open balance.
 * An override must be positive and no more than the open balance.
 */
export function decideCharge(money: ReservationMoney, overrideCents: bigint | null): ChargeDecision {
  const { balance, paid, suggestedDeposit } = money;
  if (balance <= 0n) return { type: "none" };
  const depositDue = suggestedDeposit > 0n && paid === 0n;
  const cents = depositDue && suggestedDeposit < balance ? suggestedDeposit : balance;
  const kind: ChargeKind = depositDue ? "deposit" : "balance";
  if (overrideCents === null) return { type: "charge", cents, kind };
  if (overrideCents <= 0n || overrideCents > balance) return { type: "none" };
  return { type: "charge", cents: overrideCents, kind: overrideCents === cents ? kind : "partial" };
}

/** `null` when no override was given, `"invalid"` when it is not a plain amount like `500` or `500.00`. */
export function parseOverride(raw: string | null): bigint | null | "invalid" {
  if (raw === null || raw.trim() === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(raw.trim())) return "invalid";
  return toCents(raw) ?? "invalid";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
