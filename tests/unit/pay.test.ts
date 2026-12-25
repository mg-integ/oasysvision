import assert from "node:assert/strict";
import { test } from "node:test";
import { cardQuote, formatStateCaps, onlineStatus, parseStateCaps, toCents, type PayPageData } from "../../src/lib/pay";

test("dollars to cents, exactly", () => {
  assert.equal(toCents("8548.19"), 854819);
  assert.equal(toCents("0.07"), 7);
  for (const bad of ["12", "1.005", "-1.00", "1,000.00"]) assert.throws(() => toCents(bad));
});

test("the fee goes on credit cards only", () => {
  const page = { balance: "8300.00", card_fee: "248.19", card_total: "8548.19", cards_without_fee: false } as PayPageData;
  assert.deepEqual(cardQuote(page, "credit"), { fee: "248.19", total: "8548.19" });
  for (const funding of ["debit", "prepaid", "unknown"]) assert.equal(cardQuote(page, funding), null);
  assert.deepEqual(cardQuote({ ...page, cards_without_fee: true }, "debit"), { fee: "0.00", total: "8300.00" });
  assert.equal(cardQuote({ ...page, card_fee: null, card_total: null }, "credit"), null);
});

test("Stripe's statuses", () => {
  assert.equal(onlineStatus("succeeded"), "succeeded");
  assert.equal(onlineStatus("requires_payment_method"), "failed");
  assert.equal(onlineStatus("requires_action"), "action_needed");
});

test("state limits are read and written back", () => {
  assert.deepEqual(parseStateCaps("ct 0, CO: 2%, OK 1.5"), { CT: 0, CO: 2, OK: 1.5 });
  assert.equal(parseStateCaps("Colorado 2"), null);
  assert.equal(formatStateCaps({ OK: 2, CT: 0, CO: 2 }), "CT 0, CO 2, OK 2");
});
