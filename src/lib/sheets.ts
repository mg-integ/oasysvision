// Reading and writing the spreadsheets that come in (customer POs, brand invoices) and go out (the PO file
// for the brand). Every cell is kept as text so prices and UPCs come through exactly as typed.

import { readSheet } from "read-excel-file/node";
import writeXlsxFile from "write-excel-file/node";

export type Table = { headers: string[]; rows: Record<string, string>[] };

export type ColumnRule = { from: string; to: string };

/** Reads the first sheet of an .xlsx file, or a .csv file. The first non-empty row is the header row. */
export async function readTable(data: Buffer, fileName: string): Promise<Table> {
  let grid: string[][];
  if (/\.csv$/i.test(fileName) || /\.txt$/i.test(fileName)) {
    grid = parseCsv(data.toString("utf8").replace(/^\uFEFF/, ""));
  } else if (/\.xlsx$/i.test(fileName)) {
    const sheet = await readSheet(data, { parseNumber: excelNumberText });
    grid = sheet.map((row) => row.map(cellText));
  } else {
    throw new Error("Upload an Excel (.xlsx) or CSV file.");
  }
  grid = grid.filter((r) => r.some((c) => c.trim() !== ""));
  if (grid.length === 0) throw new Error("The file is empty.");
  const headers = uniqueHeaders(grid[0].map((h) => h.trim()));
  const rows = grid.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? "").trim()])));
  return { headers, rows };
}

/**
 * Excel keeps numbers in binary, so 69.57 can be stored as "69.56999999999999". Excel shows numbers to 15
 * significant digits; we do the same, so the text matches what the person saw in Excel.
 */
export function excelNumberText(s: string): string {
  if (!/^-?\d+\.\d*$/.test(s) && !/e/i.test(s)) return s;
  const digits = s.replace(/^-|\.|e.*$/gi, "").replace(/^0+/, "").length;
  if (digits <= 15 && !/e/i.test(s)) return s;
  const n = Number(s);
  if (!Number.isFinite(n)) return s;
  let out = n.toPrecision(15);
  if (/e/i.test(out)) out = BigInt(Math.round(n)).toString();
  return out.includes(".") ? out.replace(/0+$/, "").replace(/\.$/, "") : out;
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

function uniqueHeaders(headers: string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((h, i) => {
    const base = h || `Column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      out.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    out.push(row);
  }
  return out;
}

function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Applies a store's column rules for a brand: keeps only the listed columns, in that order, under their new
 * names. No rules means every column as it came.
 */
export function applyColumnRules(headers: string[], rows: Record<string, string>[], rules: ColumnRule[]): Table {
  const used = rules.filter((r) => r.from && headers.includes(r.from));
  const cols = used.length ? used : headers.map((h) => ({ from: h, to: h }));
  return {
    headers: cols.map((c) => c.to || c.from),
    rows: rows.map((r) => Object.fromEntries(cols.map((c) => [c.to || c.from, r[c.from] ?? ""]))),
  };
}

/** Rows listed apart under the main ones, below an empty row and their own title. */
export type Section = { title: string; rows: Table["rows"] };

/** Writes a table as .xlsx or .csv. A section with no rows is left out. */
export async function writeTable(table: Table, type: "xlsx" | "csv", sheetName = "PO", section?: Section): Promise<Buffer> {
  const cells = (rows: Table["rows"]) => rows.map((r) => table.headers.map((h) => r[h] ?? ""));
  const extra = section?.rows.length ? section : null;
  if (type === "csv") {
    const lines = [table.headers, ...cells(table.rows)];
    if (extra) lines.push([], [extra.title], table.headers, ...cells(extra.rows));
    return Buffer.from(lines.map((l) => l.map(csvField).join(",")).join("\r\n") + "\r\n", "utf8");
  }
  const bold = (values: string[]) => values.map((value) => ({ value, fontWeight: "bold" as const }));
  const plain = (rows: Table["rows"]) => cells(rows).map((r) => r.map((value) => ({ value, type: String })));
  const data = [
    bold(table.headers),
    ...plain(table.rows),
    ...(extra ? [[], bold([extra.title]), bold(table.headers), ...plain(extra.rows)] : []),
  ];
  return writeXlsxFile(data, { sheet: sheetName.slice(0, 31) }).toBuffer();
}

/** Finds a header by name, ignoring case, spaces and punctuation. */
export function findHeader(headers: string[], ...candidates: string[]): string | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const c of candidates) {
    const hit = headers.find((h) => norm(h) === norm(c));
    if (hit) return hit;
  }
  return null;
}

/** UPC compare key: digits only, leading zeros dropped (Excel often loses them). */
export function upcKey(s: string | null | undefined): string {
  return (s ?? "").replace(/\D/g, "").replace(/^0+/, "");
}

/** Looks through every cell for our PO number (OV-PO-1234), to match a brand invoice to its PO. */
export function findOurPoNumber(table: Table, fileName: string): string | null {
  const re = /OV-PO-\d+/i;
  const m = re.exec(fileName);
  if (m) return m[0].toUpperCase();
  for (const h of table.headers) {
    const hm = re.exec(h);
    if (hm) return hm[0].toUpperCase();
  }
  for (const r of table.rows) {
    for (const v of Object.values(r)) {
      const vm = re.exec(v);
      if (vm) return vm[0].toUpperCase();
    }
  }
  return null;
}
