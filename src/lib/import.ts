// Turns a customer's PO file into order lines: which column is the UPC, quantity, brand and frame details.

import { findHeader, type Table } from "./sheets";

export type ImportColumns = {
  upc?: string | null;
  quantity?: string | null;
  brand?: string | null;
  model?: string | null;
  color?: string | null;
  size?: string | null;
  /** The customer's own price column: what they expect to pay before our profit is added. */
  expected_price?: string | null;
};

export const IMPORT_FIELDS: { key: keyof ImportColumns; label: string; required?: boolean }[] = [
  { key: "upc", label: "UPC" },
  { key: "quantity", label: "Quantity", required: true },
  { key: "brand", label: "Brand" },
  { key: "model", label: "Model / style" },
  { key: "color", label: "Color" },
  { key: "size", label: "Size" },
  { key: "expected_price", label: "Customer's price (before our profit)" },
];

/** Best guess at the columns from common header names. */
export function guessColumns(headers: string[]): ImportColumns {
  return {
    upc: findHeader(headers, "UPC", "UPC Code", "Barcode", "EAN", "GTIN"),
    quantity: findHeader(headers, "QTY", "Quantity", "Qty Ordered", "Order Qty", "Units"),
    brand: findHeader(headers, "BRAND", "Brand Name", "Manufacturer", "Vendor"),
    model: findHeader(headers, "MODEL", "Style", "Model Name", "Style Name", "Item", "Description"),
    color: findHeader(headers, "FRAME COLOR", "Color", "Colour", "Color Code"),
    size: findHeader(headers, "FRAME SIZE", "Size", "Eye Size"),
    expected_price: findHeader(headers, "COST PRICE", "Cost", "Price", "Unit Price", "Unit Cost"),
  };
}

/** The saved columns, if every one of them is in this file; otherwise null. */
export function savedColumnsFit(saved: ImportColumns | null | undefined, headers: string[]): ImportColumns | null {
  if (!saved || !saved.quantity) return null;
  const used = Object.values(saved).filter(Boolean) as string[];
  return used.every((h) => headers.includes(h)) ? saved : null;
}

/** Customer PO number from a file name such as "Pending Vendor-POID-100200-order-list.xlsx". */
export function poNumberFromFileName(name: string): string | null {
  const base = name.replace(/\.[a-z]+$/i, "");
  // "POID-100200-order-list-21_Dec" -> 100200: the digits right after PO / POID.
  const digits = /PO(?:ID)?[\s_#:-]*(\d{3,})/i.exec(base);
  if (digits) return digits[1];
  const m = /PO(?:ID)?[\s_#:-]*([A-Z0-9]*\d[A-Z0-9]*)/i.exec(base);
  return m ? m[1] : null;
}

/** Compare key for brand names: "CHLOE" = "Chloé", "Dolce and Gabbana" = "Dolce & Gabbana". */
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]/g, "");

export type ImportLine = {
  brand_id: string;
  upc: string | null;
  model: string | null;
  color: string | null;
  size: string | null;
  quantity: number;
  row: Record<string, string>;
};

/**
 * Builds the lines for ov_import_customer_po. Brands are matched by name, ignoring case, accents,
 * spaces and punctuation ("RAY BAN" = "Ray-Ban"). Rows without a quantity are skipped.
 */
export function buildLines(
  table: Table,
  cols: ImportColumns,
  brands: { id: string; name: string; active?: boolean }[],
  fixedBrandId: string | null,
): { lines: ImportLine[]; errors: string[] } {
  const errors: string[] = [];
  const unknownBrands = new Set<string>();
  const inactiveBrands = new Set<string>();
  const byName = new Map(brands.map((b) => [norm(b.name), b]));
  const lines: ImportLine[] = [];
  if (!cols.quantity) errors.push("Choose the quantity column.");
  if (!cols.upc && !cols.model) errors.push("Choose the UPC or the model column.");
  if (!cols.brand && !fixedBrandId) errors.push("Choose the brand column, or the brand for the whole file.");
  if (errors.length) return { lines, errors };

  table.rows.forEach((r, i) => {
    const qtyText = (r[cols.quantity!] ?? "").replace(/,/g, "");
    if (qtyText === "") return;
    const qty = Number(qtyText);
    if (!Number.isInteger(qty) || qty < 0) {
      errors.push(`Row ${i + 2}: quantity "${qtyText}" is not a whole number.`);
      return;
    }
    if (qty === 0) return;
    let brandId = fixedBrandId;
    if (cols.brand) {
      const name = r[cols.brand] ?? "";
      const brand = byName.get(norm(name));
      if (brand?.active === false) {
        inactiveBrands.add(brand.name);
        return;
      }
      brandId = brand?.id ?? null;
      if (!brandId) {
        if (name) unknownBrands.add(name);
        else errors.push(`Row ${i + 2} has no brand.`);
        return;
      }
    }
    const pick = (h?: string | null) => (h ? (r[h] ?? "").trim() || null : null);
    lines.push({
      brand_id: brandId!,
      upc: pick(cols.upc),
      model: pick(cols.model),
      color: pick(cols.color),
      size: pick(cols.size),
      quantity: qty,
      row: r,
    });
  });
  if (inactiveBrands.size) {
    errors.unshift(`These brands are marked inactive: ${[...inactiveBrands].join(", ")}. Mark them active under Brands and frames, then upload again.`);
  }
  if (unknownBrands.size) {
    errors.unshift(
      `These brands aren't set up yet: ${[...unknownBrands].join(", ")}. Add them under Brands (same name), then upload again.`,
    );
  }
  if (!errors.length && !lines.length) errors.push("No row in the file has a quantity.");
  return { lines, errors: errors.slice(0, 8) };
}
