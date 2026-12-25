// What the delete dialog says. The facts come from ov_delete_preview in the database.
import { date } from "./format";
import { money } from "./money";

export type DeleteKind = "customer_po" | "brand_po" | "shipment" | "customer_shipment" | "invoice" | "credit_note" | "payment" | "payout";

export type DeletePreview = {
  removes: { kind: DeleteKind; id: string; name: string; detail?: string; date?: string; frames?: number; amount?: string }[];
  blockers: (
    | { kind: "payment"; id: string; date: string; amount: string; invoice_id: string; invoice: string }
    | { kind: "payout"; id: string; date: string; amount: string; store: string }
  )[];
  touches: { name?: string; amount?: string; lines?: number }[];
  token: string;
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One line per record that goes too. */
export function removeText(r: DeletePreview["removes"][number]): string {
  switch (r.kind) {
    case "brand_po":
      return `Brand PO ${r.name} (${r.detail})`;
    case "shipment":
      return `Frames received ${date(r.date)}, brand invoice ${r.name} (${count(r.frames ?? 0, "frame")})`;
    case "customer_shipment":
      return `Shipment ${r.name}${r.detail ? ` (tracking ${r.detail})` : ""}`;
    case "invoice":
      return `Invoice ${r.name} (${money(r.amount)}) and its profit`;
    default:
      return `Credit note ${r.name} (${money(r.amount)})`;
  }
}

export function blockerText(b: DeletePreview["blockers"][number]): string {
  return b.kind === "payment"
    ? `Customer payment of ${money(b.amount)} on ${date(b.date)}, applied to ${b.invoice}`
    : `Payout of ${money(b.amount)} to ${b.store} on ${date(b.date)}`;
}

/** What happens to the records that stay. */
export function effectText(kind: DeleteKind, p: DeletePreview): string {
  switch (kind) {
    case "customer_po":
      return "The customer, store, brands and frames stay. You can upload the same PO again.";
    case "brand_po":
      return "The customer PO keeps these frames, and you can create the brand PO again from there under a new number.";
    case "shipment":
      return "Its frames go back to open on the brand PO, so you can receive them again.";
    case "customer_shipment":
      return "Its invoices stay, and go back to ready to ship. The number isn't used again.";
    case "invoice":
      return "Its profit comes out of your reports and the frames go back to ready to invoice. The number isn't used again. If the customer already has this invoice, a credit note is usually better.";
    case "credit_note":
      return "The amount goes back on the invoice's balance, and the store's cost and payout are restored.";
    case "payment":
      return p.touches.length
        ? `These become unpaid again: ${p.touches.map((t) => `${t.name} (${money(t.amount)})`).join(", ")}.`
        : "No invoices are affected.";
    case "payout":
      return `${count(p.touches[0]?.lines ?? 0, "line")} will show as owed to the store again.`;
  }
}
