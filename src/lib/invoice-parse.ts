// Reads a brand invoice (PDF, Excel or CSV) into its items: product codes or UPC, quantity, price per frame,
// and, where the invoice shows them, the discount, the net amount and what is on back order.
// PDFs are read as text lines; spreadsheets use the brand's saved column names.

import { getDocumentProxy } from "unpdf";
import { codeKey } from "./codes";
import { findHeader, readTable } from "./sheets";
import { parseDate, parseTerms } from "./terms";

export type InvoiceItem = {
  codes: string[]; // product codes, model codes and/or UPC
  description: string;
  quantity: number;
  price: string; // per frame, before discount, as printed
  discountPct: string | null;
  netAmount: string | null; // for the whole quantity, as printed
  backordered: number | null;
};

/** When and how much the invoice asks to be paid, as far as it says. */
export type InvoiceBill = { invoiceDate: string | null; terms: string | null; dueDate: string | null; total: string | null };

export type ParsedInvoice = {
  invoiceNumber: string | null;
  poNumber: string | null;
  bill: InvoiceBill;
  items: InvoiceItem[];
  text: string;
};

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

/** The value printed under a header such as "Invoice Number": the next line's cell nearest in x.
 *  Headers are tried in order, so the first one is preferred wherever it appears. */
function valueUnder(lines: Line[], ...headers: string[]): string | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9#]/g, "");
  for (const h of headers) {
    for (let i = 0; i < lines.length; i++) {
      for (const c of lines[i].cells) {
        const t = c.s.trim();
        if (norm(t) === norm(h) && i + 1 < lines.length) {
          const next = lines[i + 1].cells;
          if (!next.length) continue;
          const best = next.reduce((a, b) => (Math.abs(b.x - c.x) < Math.abs(a.x - c.x) ? b : a));
          return best.s;
        }
        // "Invoice Number: 123" in one cell
        const rest = t.slice(h.length);
        if (t.toLowerCase().startsWith(h.toLowerCase()) && /^[\s:#]+\S+$/.test(rest) && /[:#]/.test(rest)) {
          return rest.replace(/^[\s:#]+/, "");
        }
      }
    }
  }
  return null;
}

/** Like valueUnder, but only takes a value that `read` accepts: after the label, to its right, or below it. */
function labelled<T>(lines: Line[], read: (s: string) => T | null, ...labels: string[]): { text: string; value: T } | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const label of labels) {
    for (let i = 0; i < lines.length; i++) {
      const cells = lines[i].cells;
      for (let j = 0; j < cells.length; j++) {
        const t = cells[j].s.trim();
        const found: string[] = [];
        if (norm(t) === norm(label)) {
          // "Due Date | 01/02/2027" on one line, or a row of labels with the values on the next line.
          if (cells[j + 1]) found.push(cells[j + 1].s);
          const next = lines[i + 1]?.cells ?? [];
          if (next.length) found.push(next.reduce((a, b) => (Math.abs(b.x - cells[j].x) < Math.abs(a.x - cells[j].x) ? b : a)).s);
        } else if (t.toLowerCase().startsWith(label.toLowerCase()) && /^\s*[:#]/.test(t.slice(label.length))) {
          found.push(t.slice(label.length).replace(/^[\s:#]+/, ""));
        }
        for (const f of found) {
          const value = read(f);
          if (value !== null) return { text: f.trim(), value };
        }
      }
    }
  }
  return null;
}

/** The amount to pay: the last line that names a total and ends in an amount. */
function printedTotal(lines: Line[]): string | null {
  for (const re of [/amount due|balance due|total due|total amount|invoice total|grand total/i, /^total\b(?!.*(items|pieces|qty|quantity|units|discount|savings|tax))/i]) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const cells = lines[i].cells.map((c) => c.s.trim());
      const last = cells[cells.length - 1];
      if (cells.length > 1 && money.test(last) && re.test(cells.join(" ")) && !/sub\s*-?total/i.test(cells.join(" "))) return clean(last);
    }
  }
  return null;
}

const TERMS_LABELS = ["Terms of Payment", "Payment Terms", "Terms", "Pay Terms", "Payment Term"];

/** Exported for tests. */
export function parsePdfLines(lines: Line[]): ParsedInvoice {
  const items: InvoiceItem[] = [];
  let cur: InvoiceItem | null = null;
  for (const l of lines) {
    // "1 EA" (in one cell or two) counts as the quantity 1.
    const cells = l.cells
      .map((c) => c.s)
      .flatMap((c) => (/^\d+\s+(EA|PC|PCS|EACH|UN|UNITS?)$/i.test(c) ? [c.replace(/\s+\S+$/, "")] : [c]))
      .filter((c, i, all) => !(/^(EA|PC|PCS|EACH|UN|UNITS?)$/i.test(c) && i > 0 && /^\d+$/.test(all[i - 1])));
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
    invoiceNumber: valueUnder(lines, "Invoice Number", "Invoice No", "Invoice #", "Order Number", "Order No"),
    poNumber: valueUnder(lines, "Purchase Order Number", "PO Number", "Customer PO", "PO #", "Your Order", "Customer Reference"),
    bill: {
      invoiceDate: labelled(lines, parseDate, "Invoice Date", "Date of Invoice", "Inv Date", "Date")?.value ?? null,
      terms: labelled(lines, parseTerms, ...TERMS_LABELS)?.text ?? null,
      dueDate: labelled(lines, parseDate, "Due Date", "Payment Due", "Payment Due Date", "Net Due Date", "Date Due")?.value ?? null,
      total: printedTotal(lines),
    },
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
  // Some brands repeat the invoice's details on every row.
  const first = (...names: string[]) => {
    const col = findHeader(h, ...names);
    return (col && table.rows.map((r) => r[col]).find(Boolean)) || null;
  };
  const total = clean(first("Invoice Total", "Total Due", "Amount Due", "Balance Due") ?? "");
  const terms = first(...TERMS_LABELS);
  return {
    invoiceNumber: first("Invoice Number", "Invoice No", "Invoice #"),
    poNumber: null,
    bill: {
      invoiceDate: parseDate(first("Invoice Date", "Inv Date")),
      terms: parseTerms(terms) ? terms : null,
      dueDate: parseDate(first("Due Date", "Payment Due Date", "Net Due Date")),
      total: /^\d+(\.\d+)?$/.test(total) ? total : null,
    },
    items,
    text: "",
  };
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

/** Letters and digits only, upper case, accents and other non-ASCII characters dropped. */
function asciiKey(s: string): string {
  return s.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** The model name appears in the description, allowing one missing letter (names with ʻokina often lose one). */
function modelIn(model: string, desc: string): boolean {
  const m = asciiKey(model);
  const d = asciiKey(desc);
  if (m.length < 3) return false;
  if (d.includes(m)) return true;
  if (m.length < 5) return false;
  for (let i = 0; i + m.length + 1 <= d.length; i++) {
    const w = d.slice(i, i + m.length + 1);
    for (let k = 0; k < w.length; k++) if (w.slice(0, k) + w.slice(k + 1) === m) return true;
  }
  return false;
}

const STOP = new Set(["LENS", "WITH", "AND", "THE", "SUNGLASSES", "OPTICAL"]);

/** Does word a stand for word b? Equal, a prefix of 3+ letters, or an abbreviation (BLK for BLACK). */
function wordFits(a: string, b: string): boolean {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length >= 3 && l.startsWith(s)) return true;
  if (s.length >= 2 && s[0] === l[0]) {
    let j = 0;
    for (const ch of l) if (ch === s[j]) j++;
    return j === s.length;
  }
  return false;
}

function words(s: string): string[] {
  return s
    .normalize("NFKD")
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

export type MatchLine = { id: string; tokens: Set<string>; model?: string | null; color?: string | null };

/**
 * Index of the invoice item for each PO line, each item used once. First by any shared code (UPC or brand
 * code); then, for lines still open, by the model name in the item's description and the most color words.
 */
export function matchItems(lines: MatchLine[], items: InvoiceItem[]): Record<string, number> {
  const used = new Set<number>();
  const out: Record<string, number> = {};
  for (const l of lines) {
    const i = items.findIndex((it, idx) => !used.has(idx) && it.codes.some((c) => l.tokens.has(codeKey(c))));
    if (i >= 0) {
      out[l.id] = i;
      used.add(i);
    }
  }
  for (const l of lines) {
    if (out[l.id] !== undefined || !l.model) continue;
    const colorWords = words(l.color ?? "");
    let best = -1;
    let bestScore = -1;
    items.forEach((it, idx) => {
      if (used.has(idx) || !modelIn(l.model!, it.description)) return;
      const dw = words(it.description);
      const score = colorWords.filter((w) => dw.some((d) => wordFits(w, d))).length;
      if (score > bestScore) {
        best = idx;
        bestScore = score;
      }
    });
    if (best >= 0) {
      out[l.id] = best;
      used.add(best);
    }
  }
  return out;
}

/** A PO line ready for matching: its codes, plus model and color from the customer's row (their column names,
 *  or the usual ones). */
export function matchLine(
  id: string,
  upc: string | null,
  brandCodes: string[] | null,
  row: Record<string, string> | null,
  cols: { model?: string | null; color?: string | null } | null,
): MatchLine {
  const pick = (name: string | null | undefined, ...fallbacks: string[]) => {
    if (!row) return null;
    if (name && row[name]) return row[name];
    const key = Object.keys(row).find((k) => fallbacks.includes(k.toUpperCase().replace(/[^A-Z]/g, "")));
    return key ? row[key] : null;
  };
  return {
    id,
    tokens: lineTokens(upc, brandCodes, row),
    model: pick(cols?.model, "MODEL", "STYLE", "STYLENAME"),
    color: [pick(cols?.color, "FRAMECOLOR", "COLOR", "COLOUR"), pick(null, "LENSCOLOR", "LENS")].filter(Boolean).join(" / "),
  };
}
