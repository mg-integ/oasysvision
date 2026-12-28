// Where a PO stands, in the order it happens. The lists of POs are grouped in this order.

export const PO_STAGES = ["new", "submitted", "confirmed", "partially_shipped", "shipped", "closed"] as const;
export type PoStage = (typeof PO_STAGES)[number];

/**
 * A customer PO is as far along as its slowest brand PO: Submitted once every one is submitted, Shipped once
 * every one has shipped. As soon as some frames ship while others haven't, it is Partially shipped.
 */
export function customerPoStage(brandPoStatuses: string[]): PoStage {
  // A closed brand PO has nothing left to ship, so the others decide.
  const live = brandPoStatuses.filter((s) => s !== "closed");
  if (!live.length) return brandPoStatuses.length ? "closed" : "new";
  if (live.every((s) => s === "shipped")) return "shipped";
  if (live.some((s) => s === "shipped" || s === "partially_shipped")) return "partially_shipped";
  return PO_STAGES.find((s) => live.includes(s)) ?? "new";
}

/** The stages that have any POs, in order, each with its POs in the order given. */
export function groupByStage<T>(rows: T[], stage: (row: T) => string): { stage: PoStage; rows: T[] }[] {
  return PO_STAGES.map((s) => ({ stage: s, rows: rows.filter((r) => stage(r) === s) })).filter((g) => g.rows.length > 0);
}
