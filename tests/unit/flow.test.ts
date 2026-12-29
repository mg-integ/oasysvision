// Made-up rows only: real customer and brand files never go in this public repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyColumnRules, excelNumberText, parseCsv, readTable, writeTable } from "../../src/lib/sheets";
import { buildLines, guessColumns, poNumberFromFileName } from "../../src/lib/import";
import { lineTokens, matchItems, matchLine, parseInvoice, parsePdfLines, type Line } from "../../src/lib/invoice-parse";
import { codeKey } from "../../src/lib/codes";

const csv = `UPC,QTY,COST PRICE,BRAND,MODEL,FRAME COLOR,FRAME SIZE
0012345678905,2,85.00,Sample Shades,Harbor,ZX12-34 Black / Grey Lens,54-18-140
12345678912,0,70.00,Sample Shades,Cove,Blue,52
555,1,"1,020.50",Other Brand,Reef,Red,50
`;

test("reads a CSV, keeps text cells and quotes", async () => {
  const t = await readTable(Buffer.from(csv), "po.csv");
  assert.deepEqual(t.headers.slice(0, 3), ["UPC", "QTY", "COST PRICE"]);
  assert.equal(t.rows.length, 3);
  assert.equal(t.rows[0].UPC, "0012345678905");
  assert.equal(t.rows[2]["COST PRICE"], "1,020.50");
  assert.deepEqual(parseCsv('a,"b ""c""",d\n'), [["a", 'b "c"', "d"]]);
});

test("discontinued items are written apart, under the others", async () => {
  const table = { headers: ["UPC", "QTY"], rows: [{ UPC: "0011", QTY: "2" }] };
  const gone = { title: "Discontinued: 1 item", rows: [{ UPC: "0022", QTY: "1" }] };
  const file = await writeTable(table, "csv", "PO", gone);
  assert.equal(file.toString(), "UPC,QTY\r\n0011,2\r\n\r\nDiscontinued: 1 item\r\nUPC,QTY\r\n0022,1\r\n");
  const back = await readTable(await writeTable(table, "xlsx", "PO", gone), "po.xlsx");
  assert.deepEqual(back.rows.map((r) => r.UPC), ["0011", "Discontinued: 1 item", "UPC", "0022"]);
  assert.equal((await writeTable(table, "csv", "PO", { title: "Discontinued: 0 items", rows: [] })).toString(), "UPC,QTY\r\n0011,2\r\n");
});

test("Excel float text is cleaned to 15 significant digits", () => {
  assert.equal(excelNumberText("69.56999999999999"), "69.57");
  assert.equal(excelNumberText("12345678905"), "12345678905");
});

test("column rules remove, rename and order columns", () => {
  const t = applyColumnRules(["UPC", "QTY", "COST PRICE", "MODEL"], [{ UPC: "1", QTY: "2", "COST PRICE": "3", MODEL: "M" }], [
    { from: "QTY", to: "Quantity" },
    { from: "UPC", to: "UPC" },
  ]);
  assert.deepEqual(t.headers, ["Quantity", "UPC"]);
  assert.deepEqual(t.rows, [{ Quantity: "2", UPC: "1" }]);
  const all = applyColumnRules(["A", "B"], [{ A: "1", B: "2" }], []);
  assert.deepEqual(all.headers, ["A", "B"]);
});

test("guesses columns, skips zero quantities and reports unknown brands", async () => {
  const t = await readTable(Buffer.from(csv), "po.csv");
  const cols = guessColumns(t.headers);
  assert.equal(cols.upc, "UPC");
  assert.equal(cols.quantity, "QTY");
  const r = buildLines(t, cols, [{ id: "b1", name: "SAMPLE-SHADES" }], null);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].brand_id, "b1");
  assert.match(r.errors[0], /Other Brand/);
  assert.equal(poNumberFromFileName("POID-218000 export.xlsx"), "218000");
  assert.equal(poNumberFromFileName("Pending Vendor-POID-100200-order-list-21_Dec_2026_13_37_14 2.xlsx"), "100200");
});

test("matches brand names with accents and ampersands however the file writes them", async () => {
  const file = "UPC,QTY,BRAND\n1,1,CHLOE\n2,1,Chloé\n3,1,DOLCE AND GABBANA\n4,1,Dolce & Gabbana\n";
  const t = await readTable(Buffer.from(file), "po.csv");
  const brands = [
    { id: "c", name: "Chloé" },
    { id: "d", name: "Dolce & Gabbana" },
  ];
  const r = buildLines(t, guessColumns(t.headers), brands, null);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.lines.map((l) => l.brand_id), ["c", "c", "d", "d"]);
});

test("reads an invoice laid out like a brand PDF (made-up lines)", () => {
  const L = (y: number, ...s: string[]): Line => ({ y, cells: s.map((t, i) => ({ s: t, x: i * 50 })) });
  const inv = parsePdfLines([
    L(100, "Invoice Number", "Invoice Date"),
    L(99, "INV-0001", "01/02/2027"),
    L(98, "Purchase Order Number"),
    L(97, "OV-PO-1001"),
    L(96, "Item", "Product", "Description", "Quantity", "Price", "Amount"),
    L(95, "10", "ZX12-34 / SS0012-001", "HARBOR BLACK", "3", "120.00"),
    L(94, "1 EA are on backorder"),
    L(93, "Discount 25.00%", "-90.00"),
    L(92, "Net Price", "270.00"),
    L(91, "20", "QQ99-01 / SS0099-002", "COVE BLUE", "1", "99.50"),
    L(90, "Discount 30.00%", "-29.85"),
    L(89, "Net Price", "69.65"),
    L(88, "Item Subtotal", "339.65"),
  ]);
  assert.equal(inv.invoiceNumber, "INV-0001");
  assert.equal(inv.poNumber, "OV-PO-1001");
  assert.equal(inv.items.length, 2);
  assert.deepEqual(inv.items[0], {
    codes: ["ZX12-34", "SS0012-001"],
    description: "HARBOR BLACK",
    quantity: 3,
    price: "120.00",
    discountPct: "25.00",
    netAmount: "270.00",
    backordered: 1,
  });
  assert.equal(inv.items[1].discountPct, "30.00");
  assert.equal(inv.items[1].backordered, null);
});

test("reads a CSV invoice and matches lines by UPC or by a code inside the customer's text", async () => {
  const inv = await parseInvoice(Buffer.from("UPC,Style,Qty,Unit Price,Amount\n12345678905,,2,100.00,160.00\n,QQ99-01,1,99.50,69.65\n"), "inv.csv", {});
  assert.equal(inv.items.length, 2);
  assert.equal(inv.items[0].netAmount, "160.00");
  const lines = [
    { id: "a", tokens: lineTokens("0012345678905", null, null) },
    { id: "b", tokens: lineTokens(null, null, { "FRAME COLOR": "QQ99-01 Matte Blue / Grey Lens" }) },
    { id: "c", tokens: lineTokens(null, ["NOPE-1"], null) },
  ];
  assert.deepEqual(matchItems(lines, inv.items), { a: 0, b: 1 });
  assert.equal(codeKey(" 0012345678905 "), "12345678905");
  assert.equal(codeKey("qq99-01"), "QQ9901");
});

test("reads an order confirmation with '1 EA' quantities, wrapped descriptions and repeated headers (made-up)", () => {
  const L = (y: number, ...s: string[]): Line => ({ y, cells: s.map((t, i) => ({ s: t, x: i * 50 })) });
  const inv = parsePdfLines([
    L(100, "Total Pieces", "Order Number", "Purchase Order Number"),
    L(99, "3", "5550001", "900100 - BUDGET TEST"),
    L(98, "Item", "Material", "Description", "Qty", "Price", "Amount"),
    L(97, "10", "QX101-02 / SS0101S-001", "GREY HARBOR TEST SHINY BLACK", "1", "EA", "150.00"),
    L(96, "Discount 20 %", "-30.00"),
    L(95, "Net Price", "120.00", "120.00"),
    L(94, "20", "QX202-10 / SS0202S-002", "HCL COVE TEST MATTE", "2 EA", "100.00"),
    L(93, "DARK TORTOISE"),
    L(92, "Item", "Material", "Description", "Qty", "Price", "Amount"),
    L(91, "Discount 20 %", "-40.00"),
    L(90, "Net Price", "80.00", "160.00"),
    L(89, "30", "QX303-03 / SS0303S-001", "BLUE REEF TEST NAVY", "1", "EA", "90.00"),
    L(88, "Discount 20 %", "-18.00"),
    L(87, "Net Price", "72.00", "72.00"),
    L(86, "Items subtotal:", "352.00"),
  ]);
  assert.equal(inv.invoiceNumber, "5550001");
  assert.equal(inv.poNumber, "900100 - BUDGET TEST");
  assert.deepEqual(
    inv.items.map((i) => [i.codes[0], i.quantity, i.price, i.discountPct, i.netAmount]),
    [
      ["QX101-02", 1, "150.00", "20", "120.00"],
      ["QX202-10", 2, "100.00", "20", "160.00"],
      ["QX303-03", 1, "90.00", "20", "72.00"],
    ],
  );
  // No code in the customer's row: match on the model name (one letter may be lost) and the color words.
  const lines = [
    matchLine("a", null, null, { MODEL: "Harb\u02bbor Test", "FRAME COLOR": "Shiny Black / Neutral Grey Lens" }, null),
    matchLine("b", null, null, { MODEL: "Reef Test", "FRAME COLOR": "Matte Navy / Blue Lens" }, null),
    matchLine("c", null, null, { MODEL: "Cove Test", "FRAME COLOR": "QX202-10 Dark Tortoise" }, null),
  ];
  assert.deepEqual(matchItems(lines, inv.items), { c: 1, a: 0, b: 2 });
});

test("a file with an inactive brand is refused and says so, apart from brands that aren't set up", () => {
  const table = { headers: ["UPC", "QTY", "BRAND"], rows: [{ UPC: "1", QTY: "2", BRAND: "RAY BAN" }, { UPC: "2", QTY: "1", BRAND: "Nope" }] };
  const { errors } = buildLines(table, { upc: "UPC", quantity: "QTY", brand: "BRAND" }, [{ id: "b", name: "Ray-Ban", active: false }], null);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /aren't set up yet: Nope/);
  assert.match(errors[1], /marked inactive: Ray-Ban/);
});
