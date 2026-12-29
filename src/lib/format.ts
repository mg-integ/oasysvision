const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-05" -> "Dec 5, 2026". Works on the text, so no time zone can shift the day. */
export function date(value: string | null | undefined): string {
  if (!value) return "";
  const [y, m, d] = value.slice(0, 10).split("-");
  return `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`;
}

/** "2026-12-25T21:04:00Z" -> "Dec 25, 2026, 4:04 PM", in the office's time zone. */
export function dateTime(value: string): string {
  return new Date(value).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export const STATUS_LABELS: Record<string, string> = {
  new: "New",
  submitted: "Submitted",
  confirmed: "Confirmed",
  partially_shipped: "Partially shipped",
  shipped: "Shipped",
  closed: "Closed",
  in_stock: "In stock",
  backordered: "Backordered",
  discontinued: "Discontinued",
  pct: "Percent",
  per_frame: "Dollars per frame",
  issued: "Issued",
  emailed: "Emailed to customer",
  partially_paid: "Partially paid",
  paid: "Paid",
  profit_pct: "% of profit",
  list_cost_pct: "% of list cost",
  flat_per_frame: "Flat fee per frame",
  store_account: "Store account",
  volume: "Volume",
  collection: "Collection",
  promotion: "Promotion",
  cancelled: "Cancelled",
  closed_short: "Closed short",
  return: "Return",
  defect: "Defect",
  unsold: "Unsold",
  price_correction: "Price correction",
  other: "Other",
  ach: "ACH",
  card: "Card",
  check: "Check",
  wire: "Wire",
  owner: "Owner",
  partner: "Partner",
  staff: "Staff",
  store_viewer: "Store viewer",
  pending: "No access yet",
};

export function label(value: string | null | undefined): string {
  if (!value) return "";
  return STATUS_LABELS[value] ?? value;
}

/** Line statuses: "pending" here means not confirmed by the brand yet (for a user it means no access yet). */
export function lineLabel(value: string | null | undefined): string {
  if (value === "pending") return "Not confirmed";
  return label(value);
}
