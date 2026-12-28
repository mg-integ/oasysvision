// The lists the app is set up with, and what the dialog says when one of them is deleted.
// The facts come from ov_record_delete_preview in the database.
import { date } from "./format";
import { money } from "./money";

export type RecordKind = "customer" | "store" | "brand" | "manufacturer";
export type ListKind = RecordKind | "frame";

export const NOUNS: Record<ListKind, [one: string, many: string]> = {
  customer: ["customer", "customers"],
  store: ["store", "stores"],
  brand: ["brand", "brands"],
  manufacturer: ["manufacturer", "manufacturers"],
  frame: ["frame", "frames"],
};

export function isRecordKind(kind: string): kind is RecordKind {
  return kind !== "frame" && Object.hasOwn(NOUNS, kind);
}

export type RecordPreview = {
  removes: { kind: "markup" | "frame" | "account" | "share" | "discount_rule" | "login" | "brand"; count: number }[];
  uses: { kind: "customer_po" | "payment" | "payout"; id: string; name: string | null; date: string; amount: string | null }[];
  /** All of them; `uses` holds the first 20. */
  use_count: number;
  active: boolean;
  token: string;
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One line per kind of set-up that goes with the record. A manufacturer's brands stay, so they aren't listed. */
export function recordRemoves(p: RecordPreview): string[] {
  const names = {
    markup: "markup",
    frame: "frame",
    account: "store and brand account",
    share: "profit or rebate share",
    discount_rule: "discount rule",
    login: "store login's access",
  };
  return p.removes.flatMap((r) => {
    if (r.kind === "brand") return [];
    if (r.kind === "login") return [r.count === 1 ? "1 login's access to this store" : `${r.count} logins' access to this store`];
    return [count(r.count, names[r.kind])];
  });
}

export function usedByText(u: RecordPreview["uses"][number]): string {
  if (u.kind === "customer_po") return `Customer PO ${u.name} of ${date(u.date)}`;
  return `${u.kind === "payment" ? "Customer payment" : "Store payout"} of ${money(u.amount)} on ${date(u.date)}`;
}

export function usedByHref(kind: RecordKind, id: string, u: RecordPreview["uses"][number]): string {
  if (u.kind === "customer_po") return `/orders/${u.id}`;
  return u.kind === "payment" ? `/payments?${kind}=${id}` : `/store-payouts?${kind}=${id}`;
}

export function recordEffect(kind: RecordKind, p: RecordPreview): string {
  if (kind === "manufacturer") {
    const n = p.removes[0]?.count ?? 0;
    return n ? `Its ${count(n, "brand")} will stay, with no manufacturer set.` : "No brands are linked to it.";
  }
  return `No orders use this ${NOUNS[kind][0]}. To keep it but stop using it, mark it inactive instead.`;
}
