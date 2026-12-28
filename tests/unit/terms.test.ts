import { test } from "node:test";
import assert from "node:assert/strict";
import { billStart } from "../../src/lib/bills";
import { parseInvoice, parsePdfLines, type Line } from "../../src/lib/invoice-parse";
import { dueDates, parseDate, parseTerms } from "../../src/lib/terms";

const days = (s: string) => parseTerms(s)?.days ?? null;

test("reads the payment terms brands print", () => {
  assert.deepEqual(days("Net 60"), [60]);
  assert.deepEqual(days("NET30"), [30]);
  assert.deepEqual(days("Split Payment Net 30, 60, 90"), [30, 60, 90]);
  assert.deepEqual(days("30/60/90"), [30, 60, 90]);
  assert.deepEqual(days("3 equal payments 30-60-90 days"), [30, 60, 90]);
  assert.deepEqual(days("2% 10, Net 30"), [30]);
  assert.deepEqual(days("2% 10 days net 30 days"), [30]);
  assert.deepEqual(days("2/10 net 30"), [30]);
  assert.deepEqual(days("1/10, n/45"), [45]);
  assert.deepEqual(days("n/30"), [30]);
  assert.deepEqual(days("Prepaid Terms"), [0]);
  assert.deepEqual(days("Due on receipt"), [0]);
  assert.deepEqual(parseTerms("Net 30 EOM"), { days: [30], endOfMonth: true });
});

test("leaves terms it can't be sure of to a person", () => {
  for (const s of ["", "See contract", "10th prox", "Net 90, 60, 30", "Net 30 dated 01/02/2027", "PPA Customer Pays Freight", "Net 2027", "555-0100"])
    assert.equal(parseTerms(s), null, s);
});

test("works out due dates without shifting a day", () => {
  assert.deepEqual(dueDates("2026-12-28", parseTerms("Net 30, 60, 90")), ["2027-01-27", "2027-02-26", "2027-03-28"]);
  assert.deepEqual(dueDates("2027-02-10", parseTerms("EOM")), ["2027-02-28"]);
  assert.deepEqual(dueDates("2026-12-10", parseTerms("Net 30 EOM")), ["2027-01-30"]);
  assert.deepEqual(dueDates("", parseTerms("Net 30")), []);
});

test("reads printed dates, US order", () => {
  for (const s of ["04/23/2026", "4/23/26", "Apr 23, 2026", "April 23 2026", "23-APR-26", "2026-04-23"]) assert.equal(parseDate(s), "2026-04-23", s);
  for (const s of ["23/04/2026", "02/30/2027", "04.05.2026", "INV-1", ""]) assert.equal(parseDate(s), null, s);
});

const L = (y: number, ...s: string[]): Line => ({ y, cells: s.map((t, i) => ({ s: t, x: i * 50 })) });

test("reads the bill from an invoice with labels above the values (made-up)", () => {
  const { bill } = parsePdfLines([
    L(100, "Invoice Number", "Invoice Date", "Due Date"),
    L(99, "INV-0001", "01/02/2027", "03/03/2027"),
    L(98, "Terms of Payment", "Terms of delivery"),
    L(97, "Net 60", "Customer pays freight"),
    L(96, "10", "ZX12-34", "HARBOR BLACK", "3", "120.00"),
    L(95, "Item Subtotal", "360.00"),
    L(94, "Freight", "12.50"),
    L(93, "Total Amount (USD)", "372.50"),
    L(92, "Total items delivered:", "3.00"),
  ]);
  assert.deepEqual(bill, { invoiceDate: "2027-01-02", terms: "Net 60", dueDate: "2027-03-03", total: "372.50" });
});

test("reads the bill from an invoice with values beside the labels (made-up)", () => {
  const { bill } = parsePdfLines([
    L(100, "Invoice Date:", "01/02/2027"),
    L(99, "Terms of payment:", "Split Payment Net 30, 60, 90"),
    L(98, "Terms of Delivery:", "PPA"),
    L(97, "Total:", "100.00"),
  ]);
  assert.deepEqual(bill, { invoiceDate: "2027-01-02", terms: "Split Payment Net 30, 60, 90", dueDate: null, total: "100.00" });
  assert.deepEqual(billStart(bill, "Net 45").dates, ["2027-02-01", "2027-03-03", "2027-04-02"]);
});

test("reads the bill from repeated CSV columns", async () => {
  const csv = "Invoice Number,Invoice Date,Terms,UPC,Qty,Unit Price\nA-1,01/02/2027,Net 30,123456789012,1,50.00\n";
  const inv = await parseInvoice(Buffer.from(csv), "a.csv", {});
  assert.equal(inv.invoiceNumber, "A-1");
  assert.deepEqual(inv.bill, { invoiceDate: "2027-01-02", terms: "Net 30", dueDate: null, total: null });
});

test("falls back to the brand's usual terms, but a printed due date wins", () => {
  const none = { invoiceDate: "2027-01-02", terms: null, dueDate: null, total: null };
  assert.deepEqual(billStart(none, "Net 30").dates, ["2027-02-01"]);
  assert.match(billStart(none, "Net 30").note, /usual/);
  assert.deepEqual(billStart({ ...none, dueDate: "2027-02-15" }, "Net 30").dates, ["2027-02-15"]);
  assert.deepEqual(billStart({ ...none, terms: "Net 30", dueDate: "2027-02-05" }, null).dates, ["2027-02-05"]);
  assert.deepEqual(billStart(none, null).dates, []);
});
