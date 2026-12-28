// Ordering caps: how many pieces may be ordered from each store's account with a brand, per period.
// The counting is done in the database (ov_cap_usage, ov_brand_po_caps); this is only how it reads on screen.

export type CapPeriod = "week" | "month" | "quarter" | "year";
export const CAP_PERIODS: Record<CapPeriod, string> = { week: "Week", month: "Month", quarter: "Quarter", year: "Year" };

export type CapUsage = {
  account_id: string;
  store_id: string;
  store: string;
  brand_id: string;
  brand: string;
  account_number: string;
  /** null = no cap */
  order_cap: number | null;
  /** submitted in this period */
  ordered: number;
  /** on brand POs not submitted yet */
  waiting: number;
  /** submitted in the period before */
  previous: number;
};

export type PoCap = {
  brand_po_id: string;
  order_cap: number;
  pieces: number;
  /** by the account's other POs in the period */
  ordered: number;
  over_by: number;
  override_note: string | null;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The period that starts on this day: "December 2026", "Q4 2026", "2026", "week of Dec 28". */
export function periodName(period: CapPeriod, startsOn: string): string {
  const [y, m, d] = startsOn.slice(0, 10).split("-").map(Number);
  if (period === "year") return String(y);
  if (period === "quarter") return `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
  if (period === "week") return `week of ${MONTHS[m - 1].slice(0, 3)} ${d}`;
  return `${MONTHS[m - 1]} ${y}`;
}

export function pieces(n: number): string {
  return `${n.toLocaleString("en-US")} piece${n === 1 ? "" : "s"}`;
}

/** Where an account stands. `kind` is a badge colour. */
export function capState(u: Pick<CapUsage, "order_cap" | "ordered" | "waiting">): { kind: "bad" | "warn" | "ok"; text: string } | null {
  if (u.order_cap === null) return null;
  const left = u.order_cap - u.ordered;
  if (left < 0) return { kind: "bad", text: `Over by ${-left}` };
  if (u.waiting > left) return { kind: "warn", text: left === 0 ? "Full, more waiting" : `${left} left, ${u.waiting} waiting` };
  if (left === 0) return { kind: "warn", text: "Full" };
  return { kind: "ok", text: `${left} left` };
}

/** A typed cap: blank means no cap, undefined means it isn't a whole number. */
export function parseCap(value: string | null): number | null | undefined {
  const s = (value ?? "").replace(/[,\s]/g, "");
  if (s === "") return null;
  return /^\d{1,7}$/.test(s) ? Number(s) : undefined;
}

export type CapGroup = { id: string; name: string; rows: CapUsage[]; ordered: number; waiting: number; previous: number; cap: number | null };

/** Accounts under each store or each brand, with totals. A group's cap is known only when every account in it has one. */
export function groupCaps(rows: CapUsage[], by: "store" | "brand"): CapGroup[] {
  const groups = new Map<string, CapGroup>();
  for (const r of rows) {
    const id = by === "store" ? r.store_id : r.brand_id;
    let g = groups.get(id);
    if (!g) groups.set(id, (g = { id, name: by === "store" ? r.store : r.brand, rows: [], ordered: 0, waiting: 0, previous: 0, cap: 0 }));
    g.rows.push(r);
    g.ordered += r.ordered;
    g.waiting += r.waiting;
    g.previous += r.previous;
    g.cap = g.cap === null || r.order_cap === null ? null : g.cap + r.order_cap;
  }
  const other = by === "store" ? "brand" : "store";
  for (const g of groups.values()) g.rows.sort((a, b) => a[other].localeCompare(b[other]));
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}
