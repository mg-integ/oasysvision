// Reads a brand invoice (PDF, Excel or CSV) into its items: product codes or UPC, quantity, price per frame,
// and, where the invoice shows them, the discount, the net amount and what is on back order.
// PDFs are read as text lines; spreadsheets use the brand's saved column names.

import { getDocumentProxy } from "unpdf";
import { codeKey } from "./codes";
import { findHeader, readTable } from "./sheets";

export type InvoiceItem = {
  codes: string[]; // product codes, model codes and/or UPC
  description: string;
  quantity: number;
  price: string; // per frame, before discount, as printed
  discountPct: string | null;
  netAmount: string | null; // for the whole quantity, as printed
  backordered: number | null;
};

export type ParsedInvoice = { invoiceNumber: string | null; poNumber: string | null; items: InvoiceItem[]; text: string };

export type InvoiceColumns = { upc?: string | null; quantity?: string | null; price?: string | null; net?: string | null };

type Cell = { s: string; x: number };
export type Line = { y: number; cells: Cell[] };

const money = /^-?\$?[\d,]+\.\d{2}$/;
const clean = (s: string) => s.replace(/[$,]/g, "");

/** PDF to lines of cells, top to bottom, left to right. */
async function pdfLines(data: Buffer): Promise<Line[]> {
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const out: Line[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const items = (tc.items as { str?: string; transform?: number[] }[])
      .filter((i) => i.str && i.str.trim() !== "" && i.transform)
      .map((i) => ({ s: i.str!.trim(), x: i.transform![4], y: i.transform![5] - p * 10000 }));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Line[] = [];
    for (const it of items) {
      const l = lines.find((l) => Math.abs(l.y - it.y) < 2.5);
      if (l) l.cells.push({ s: it.s, x: it.x });
      else lines.push({ y: it.y, cells: [{ s: it.s, x: it.x }] });
    }
    lines.forEach((l) => l.cells.sort((a, b) => a.x - b.x));
    out.push(...lines);
  }
  return out;
}

/** The value printed under a header such as "Invoice Number": the next line's cell nearest in x. */
function valueUnder(lines: Line[], ...headers: string[]): string | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9#]/g, "");
  for (let i = 0; i < lines.length - 1; i++) {
    for (const c of lines[i].cells) {
      if (headers.some((h) => norm(c.s) === norm(h))) {
        const next = lines[i + 1].cells;
        if (!next.length) continue;
        const best = next.reduce((a, b) => (Math.abs(b.x - c.x) < Math.abs(a.x - c.x) ? b : a));
        return best.s;
      }
      // "Invoice Number: 123" on one line
      for (const h of headers) {
        const t = c.s.trim();
        if (t.toLowerCase().startsWith(h.toLowerCase()) && /^[\s:#]+\S+$/.test(t.slice(h.length)) && /[:#]/.test(t.slice(h.length))) {
          return t.slice(h.length).replace(/^[\s:#]+/, "");
        }
      }
    }
  }
  return null;
}

/** Exported for tests. */
export function parsePdfLines(lines: Line[]): ParsedInvoice {
  const items: InvoiceItem[] = [];
  let cur: InvoiceItem | null = null;
  for (const l of lines) {
    const cells = l.cells.map((c) => c.s);
    const text = cells.join(" ");
    const last = cells[cells.length - 1];
    const prev = cells[cells.length - 2];
    // An item: ... code(s) ... description, quantity, price (an amount may follow).
    let qtyIdx = -1;
    if (cells.length >= 3 && money.test(last) && /^\d+$/.test(prev ?? "")) qtyIdx = cells.length - 2;
    else if (cells.length >= 4 && money.test(last) && money.test(prev ?? "") && /^\d+$/.test(cells[cells.length - 3])) qtyIdx = cells.length - 3;
    if (qtyIdx > 0 && !/discount|net price|subtotal|total/i.test(text)) {
      const before = cells.slice(0, qtyIdx);
      // Drop a leading line number ("260"), keep code-like cells; the longest wordy cell is the description.
      const body = /^\d{1,5}$/.test(before[0]) && before.length > 1 ? before.slice(1) : before;
      const codes = body
        .flatMap((c) => c.split(/\s*\/\s*/))
        .filter((c) => /\d/.test(c) && /^[A-Z0-9][A-Z0-9.\-]{2,}$/i.test(c));
      const description = body.filter((c) => !codes.includes(c) && !/^[A-Z0-9.\-\s/]+$/.test(c) || /\s/.test(c) && !c.includes("/")).join(" ") || body.join(" ");
      cur = {
        codes,
        description,
        quantity: Number(cells[qtyIdx]),
        price: clean(cells[qtyIdx + 1]),
        discountPct: null,
        netAmount: qtyIdx + 2 < cells.length ? clean(cells[qtyIdx + 2]) : null,
        backordered: null,
      };
      items.push(cur);
      continue;
    }
    if (!cur) continue;
    const bo = /(\d+)\s*(?:EA|PCS?|units?)?\s*(?:are|is)?\s*on\s*back\s*-?order/i.exec(text);
    if (bo) cur.backordered = Number(bo[1]);
    const disc = /discount\s*([\d.]+)\s*%/i.exec(text);
    if (disc) cur.discountPct = disc[1];
    if (/net\s*(price|amount)/i.test(text) && money.test(last)) cur.netAmount = clean(last);
    if (/subtotal|total amount/i.test(text)) cur = null;
  }
  return {
    invoiceNumber: valueUnder(lines, "Invoice Number", "Invoice No", "Invoice #"),
    poNumber: valueUnder(lines, "Purchase Order Number", "PO Number", "Customer PO", "PO #", "Your Order", "Customer Reference"),
    items,
    text: lines.map((l) => l.cells.map((c) => c.s).join(" ")).join("\n"),
  };
}

export async function parseInvoice(data: Buffer, fileName: string, cols: InvoiceColumns): Promise<ParsedInvoice> {
  if (/\.pdf$/i.test(fileName)) return parsePdfLines(await pdfLines(data));
  const table = await readTable(data, fileName);
  const h = table.headers;
  const upc = (cols.upc && h.includes(cols.upc) ? cols.upc : null) ?? findHeader(h, "UPC", "UPC Code", "EAN", "Barcode");
  const qty = (cols.quantity && h.includes(cols.quantity) ? cols.quantity : null) ?? findHeader(h, "Qty Shipped", "Shipped", "Qty", "Quantity");
  const price = (cols.price && h.includes(cols.price) ? cols.price : null) ?? findHeader(h, "Unit Price", "Price", "List Price", "Wholesale");
  const net = (cols.net && h.includes(cols.net) ? cols.net : null) ?? findHeader(h, "Net Amount", "Amount", "Extended", "Net");
  const style = findHeader(h, "Style", "Product", "Item", "Model", "SKU");
  const items: InvoiceItem[] = [];
  for (const r of table.rows) {
    const q = Number((qty ? r[qty] : "").replace(/,/g, ""));
    if (!Number.isInteger(q) || q <= 0) continue;
    const codes = [upc ? r[upc] : "", style ? r[style] : ""].flatMap((c) => (c ?? "").split(/\s*\/\s*/)).filter(Boolean);
    items.push({
      codes,
      description: style ? r[style] : codes.join(" "),
      quantity: q,
      price: price ? clean(r[price] ?? "") : "",
      discountPct: null,
      netAmount: net && net !== price ? clean(r[net] ?? "") || null : null,
      backordered: null,
    });
  }
  return { invoiceNumber: null, poNumber: null, items, text: "" };
}

/** Every code-like word in a PO line: its UPC, saved brand codes and words from the customer's row. */
export function lineTokens(upc: string | null, brandCodes: string[] | null, row: Record<string, string> | null): Set<string> {
  const t = new Set<string>();
  if (upc) t.add(codeKey(upc));
  (brandCodes ?? []).forEach((c) => t.add(codeKey(c)));
  for (const v of Object.values(row ?? {})) {
    for (const w of v.split(/[\s/,;]+/)) {
      const k = codeKey(w);
      if (k.length >= 4 && /\d/.test(k)) t.add(k);
    }
  }
  return t;
}

/** Index of the invoice item for each PO line (by any shared code), each item used once. */
export function matchItems(lines: { id: string; tokens: Set<string> }[], items: InvoiceItem[]): Record<string, number> {
  const used = new Set<number>();
  const out: Record<string, number> = {};
  for (const l of lines) {
    const i = items.findIndex((it, idx) => !used.has(idx) && it.codes.some((c) => l.tokens.has(codeKey(c))));
    if (i >= 0) {
      out[l.id] = i;
      used.add(i);
    }
  }
  return out;
}
