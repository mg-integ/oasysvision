import { test } from "node:test";
import assert from "node:assert/strict";
import { capState, groupCaps, parseCap, periodName, type CapUsage } from "../../src/lib/caps";

const row = (store: string, brand: string, order_cap: number | null, ordered = 0, waiting = 0): CapUsage => ({
  account_id: `${store}-${brand}`, store_id: store, store, brand_id: brand, brand, account_number: "1", order_cap, ordered, waiting, previous: 1,
});

test("the period reads as people say it", () => {
  assert.equal(periodName("month", "2026-12-01"), "December 2026");
  assert.equal(periodName("quarter", "2026-10-01"), "Q4 2026");
  assert.equal(periodName("week", "2026-12-28"), "week of Dec 28");
  assert.equal(periodName("year", "2026-01-01"), "2026");
});

test("where an account stands against its cap", () => {
  assert.equal(capState(row("A", "X", null, 50)), null);
  assert.deepEqual(capState(row("A", "X", 100, 60, 40)), { kind: "ok", text: "40 left" });
  assert.deepEqual(capState(row("A", "X", 100, 60, 41)), { kind: "warn", text: "40 left, 41 waiting" });
  assert.deepEqual(capState(row("A", "X", 100, 100)), { kind: "warn", text: "Full" });
  assert.deepEqual(capState(row("A", "X", 100, 112)), { kind: "bad", text: "Over by 12" });
});

test("a typed cap: blank is no cap, 0 is none allowed, anything else must be whole", () => {
  assert.equal(parseCap(""), null);
  assert.equal(parseCap("0"), 0);
  assert.equal(parseCap("1,200"), 1200);
  assert.equal(parseCap("-5"), undefined);
  assert.equal(parseCap("12.5"), undefined);
});

test("by brand adds up its stores; one store without a cap leaves the brand's total open", () => {
  const rows = [row("B", "Maui", 50, 10), row("A", "Maui", 100, 20, 5), row("A", "Oak", null, 3)];
  const [maui, oak] = groupCaps(rows, "brand");
  assert.deepEqual([maui.name, maui.cap, maui.ordered, maui.waiting, maui.previous], ["Maui", 150, 30, 5, 2]);
  assert.deepEqual(maui.rows.map((r) => r.store), ["A", "B"]);
  assert.equal(oak.cap, null);
  assert.equal(groupCaps(rows, "store")[0].cap, null);
});
