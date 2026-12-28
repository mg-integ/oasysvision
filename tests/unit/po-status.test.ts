import { test } from "node:test";
import assert from "node:assert/strict";
import { customerPoStage, groupByStage } from "../../src/lib/po-status";

test("a customer PO is as far along as its slowest brand PO", () => {
  assert.equal(customerPoStage([]), "new");
  assert.equal(customerPoStage(["submitted", "new"]), "new");
  assert.equal(customerPoStage(["confirmed", "submitted"]), "submitted");
  assert.equal(customerPoStage(["confirmed", "confirmed"]), "confirmed");
  assert.equal(customerPoStage(["shipped", "shipped"]), "shipped");
});

test("some shipped and some not is Partially shipped", () => {
  assert.equal(customerPoStage(["shipped", "new"]), "partially_shipped");
  assert.equal(customerPoStage(["partially_shipped", "confirmed"]), "partially_shipped");
});

test("a closed brand PO doesn't hold the others back", () => {
  assert.equal(customerPoStage(["closed", "shipped"]), "shipped");
  assert.equal(customerPoStage(["closed", "confirmed"]), "confirmed");
  assert.equal(customerPoStage(["closed"]), "closed");
});

test("groups come in the order things happen, keeping each group's own order", () => {
  const rows = ["shipped 1", "new 1", "confirmed 1", "new 2"];
  assert.deepEqual(
    groupByStage(rows, (r) => r.split(" ")[0]),
    [
      { stage: "new", rows: ["new 1", "new 2"] },
      { stage: "confirmed", rows: ["confirmed 1"] },
      { stage: "shipped", rows: ["shipped 1"] },
    ],
  );
});
