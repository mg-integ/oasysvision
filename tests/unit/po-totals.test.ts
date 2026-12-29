import { test } from "node:test";
import assert from "node:assert/strict";
import { brandPoTotal, customerPoTotal, lineTotals, totalText } from "../../src/lib/po-totals";

const line = (qty_ordered: number, qty_closed = 0, line_status = "pending") => ({ qty_ordered, qty_closed, line_status });

test("discontinuing 7 of 77 frames leaves a total of 70", () => {
  const t = lineTotals([line(70), line(5, 5, "discontinued"), line(2, 2, "discontinued")]);
  assert.deepEqual(t, { total: 70, discontinued: 7, closed: 0 });
  assert.equal(totalText(t), "70 frames · 7 discontinued");
  assert.equal(brandPoTotal({ qty_received: 0, qty_back_ordered: 70 }), 70);
});

test("frames that shipped before the rest was discontinued still count", () => {
  // 10 ordered, 4 shipped, 6 discontinued
  assert.equal(lineTotals([line(10, 6, "discontinued")]).total, 4);
  assert.equal(brandPoTotal({ qty_received: 4, qty_back_ordered: 0 }), 4);
});

test("frames closed from Back orders come off too, named apart", () => {
  assert.equal(totalText(lineTotals([line(3, 2, "backordered")])), "1 frame · 2 closed");
});

test("a customer PO's total covers all its brand POs, and lines without one", () => {
  assert.equal(
    customerPoTotal([
      { quantity: 70, brand_po_lines: { qty_closed: 0 } },
      { quantity: 7, brand_po_lines: [{ qty_closed: 7 }] },
      { quantity: 3, brand_po_lines: null },
    ]),
    73,
  );
});
