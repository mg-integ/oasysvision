// How many frames a PO still stands for. Frames that were discontinued, cancelled or closed short will never
// arrive, so they come off the total; the ordered quantity on each line stays as the record of the order.

type LineQty = { qty_ordered: number; qty_closed: number; line_status: string };

/** A brand PO's total from v_brand_pos: what shipped plus what is still open. */
export function brandPoTotal(po: { qty_received: number; qty_back_ordered: number }): number {
  return po.qty_received + po.qty_back_ordered;
}

/** A PO's total from its lines, and what came off it. */
export function lineTotals(lines: LineQty[]): { total: number; discontinued: number; closed: number } {
  const t = { total: 0, discontinued: 0, closed: 0 };
  for (const l of lines) {
    t.total += l.qty_ordered - l.qty_closed;
    if (l.line_status === "discontinued") t.discontinued += l.qty_closed;
    else t.closed += l.qty_closed;
  }
  return t;
}

type OrderLine = { quantity: number; brand_po_lines: { qty_closed: number } | { qty_closed: number }[] | null };

/** A customer PO's total. A line without a brand PO still counts in full. */
export function customerPoTotal(lines: OrderLine[]): number {
  return lines.reduce((n, l) => n + l.quantity - [l.brand_po_lines ?? []].flat().reduce((c, b) => c + b.qty_closed, 0), 0);
}

/** "70 frames · 7 discontinued" */
export function totalText(t: { total: number; discontinued: number; closed: number }): string {
  return [
    `${t.total} frame${t.total === 1 ? "" : "s"}`,
    t.discontinued > 0 && `${t.discontinued} discontinued`,
    t.closed > 0 && `${t.closed} closed`,
  ]
    .filter(Boolean)
    .join(" · ");
}
