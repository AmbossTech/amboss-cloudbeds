import assert from "node:assert/strict";
import test from "node:test";
import { decideCharge, extractReservationMoney, fiatToSats, formatCents, parseOverride, toCents } from "../src/lib/money";

const money = (balance: number | string, paid: number, suggestedDeposit: string) =>
  extractReservationMoney({ data: { balance, balanceDetailed: { suggestedDeposit, paid } } })!;

test("MXN 2,450 at a 1,500,000 BTC price is 163333 sats", () => {
  assert.equal(fiatToSats("2450.00", "1500000"), "163333");
  assert.equal(fiatToSats("2450", "1500000.00"), "163333");
  assert.throws(() => fiatToSats("0", "1500000"));
});

test("deposit when nothing is paid, otherwise the open balance", () => {
  assert.deepEqual(decideCharge(money(5000, 0, "2450.00"), null), { type: "charge", cents: 245000n, kind: "deposit" });
  assert.deepEqual(decideCharge(money(1500, 100, "500.00"), null), { type: "charge", cents: 150000n, kind: "balance" });
  assert.deepEqual(decideCharge(money("800.00", 0, "0.00"), null), { type: "charge", cents: 80000n, kind: "balance" });
  assert.deepEqual(decideCharge(money(1000, 0, "2450.00"), null), { type: "charge", cents: 100000n, kind: "deposit" });
  assert.deepEqual(decideCharge(money(0, 100, "100.00"), null), { type: "none" });
  assert.deepEqual(decideCharge(money(-5, 100, "0"), 100n), { type: "none" });
});

test("an amount override must be inside the open balance", () => {
  const open = money(2000, 0, "500.00");
  assert.deepEqual(decideCharge(open, toCents("1000.00")), { type: "charge", cents: 100000n, kind: "partial" });
  assert.deepEqual(decideCharge(open, toCents("500")), { type: "charge", cents: 50000n, kind: "deposit" });
  assert.deepEqual(decideCharge(open, toCents("2000.01")), { type: "none" });
  assert.deepEqual(decideCharge(open, 0n), { type: "none" });
  assert.equal(parseOverride(null), null);
  assert.equal(parseOverride("12.5"), 1250n);
  assert.equal(parseOverride("1e3"), "invalid");
  assert.equal(parseOverride("-1"), "invalid");
  assert.equal(parseOverride("1.234"), "invalid");
});

test("amount formatting", () => {
  assert.equal(formatCents(245000n), "2450.00");
  assert.equal(formatCents(245000n, true), "2,450.00");
  assert.equal(formatCents(5n), "0.05");
});

test("extractReservationMoney keeps only balance figures", () => {
  const value = extractReservationMoney({
    success: true,
    data: { guestName: "Ada Lovelace", guestEmail: "ada.lovelace@example.com", balance: 10, balanceDetailed: { suggestedDeposit: "0.00", paid: 0 } },
  });
  assert.deepEqual(Object.keys(value ?? {}).sort(), ["balance", "paid", "suggestedDeposit"]);
  assert.equal(extractReservationMoney({ data: { guestName: "x" } }), null);
});
