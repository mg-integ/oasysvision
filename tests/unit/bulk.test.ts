import { test } from "node:test";
import assert from "node:assert/strict";
import { countOf, failureText } from "../../src/lib/bulk";
import { sumMoney } from "../../src/lib/money";

const po = ["brand PO", "brand POs"] as const;

test("counts read as one or many", () => {
  assert.equal(countOf(1, po), "1 brand PO");
  assert.equal(countOf(4, po), "4 brand POs");
});

test("failures are grouped by reason and long lists are cut", () => {
  assert.equal(failureText([], po), null);
  const failed = ["A", "B", "C", "D", "E"].map((name) => ({ name, reason: "Already submitted" }));
  assert.equal(
    failureText([...failed, { name: "F", reason: "Not found." }], po),
    "6 brand POs not changed. A, B, C and 2 more: Already submitted. F: Not found.",
  );
});

test("amounts add up exactly, credits included", () => {
  assert.equal(sumMoney(["0.10", "0.20", "1234.5"]), "1234.80");
  assert.equal(sumMoney(["10.00", "-12.25"]), "-2.25");
  assert.equal(sumMoney([]), "0.00");
});
