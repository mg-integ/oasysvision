// Pure helpers for paying online (no keys, no network).
import type { BillTo, Company, InvoiceDoc, InvoiceDocLine } from "@/components/invoice-document";

export type OnlineStatus = "starting" | "action_needed" | "processing" | "succeeded" | "failed" | "canceled";

/** What ov_pay_page returns: the customer's copy of the invoice, and the latest try at paying it. */
export type PayPageData = {
  enabled: boolean;
  balance: string;
  card_fee: string | null;
  card_total: string | null;
  cards_without_fee: boolean;
  company: Company;
  bill_to: BillTo;
  invoice: InvoiceDoc;
  notes: string | null;
  lines: InvoiceDocLine[];
  last: {
    id: string;
    status: OnlineStatus;
    open: boolean;
    method: "ach" | "card";
    amount: string;
    card_fee: string;
    total: string;
    paid_with: string | null;
    next_url: string | null;
    failure: string | null;
    intent: string | null;
  } | null;
};

/** "8548.19" -> 854819, as Stripe wants it. */
export function toCents(amount: string): number {
  const m = /^(\d+)\.(\d{2})$/.exec(amount);
  if (!m) throw new Error(`Not a dollar amount: ${amount}`);
  return Number(m[1] + m[2]);
}

/** Stripe's status for a payment, in the app's words. */
export function onlineStatus(stripeStatus: string): OnlineStatus {
  switch (stripeStatus) {
    case "succeeded":
    case "processing":
    case "canceled":
      return stripeStatus;
    case "requires_payment_method":
      return "failed";
    default:
      return "action_needed";
  }
}

/** What a card costs the customer. Card rules allow the fee on credit cards only; null = this card can't be used. */
export function cardQuote(page: PayPageData, funding: string): { fee: string; total: string } | null {
  if (funding === "credit" && page.card_fee !== null && page.card_total !== null) {
    return { fee: page.card_fee, total: page.card_total };
  }
  return page.cards_without_fee ? { fee: "0.00", total: page.balance } : null;
}

/** "CT 0, CO 2" -> { CT: 0, CO: 2 }; null if any part can't be read. */
export function parseStateCaps(input: string): Record<string, number> | null {
  const caps: Record<string, number> = {};
  for (const part of input.split(/[,;\n]/).map((s) => s.trim())) {
    if (!part) continue;
    const m = /^([A-Za-z]{2})\s*:?\s*(\d+(?:\.\d+)?)\s*%?$/.exec(part);
    if (!m) return null;
    caps[m[1].toUpperCase()] = Number(m[2]);
  }
  return caps;
}

export function formatStateCaps(caps: Record<string, number>): string {
  return Object.entries(caps)
    .sort(([a, x], [b, y]) => x - y || a.localeCompare(b))
    .map(([state, cap]) => `${state} ${cap}`)
    .join(", ");
}

/** The app's public address, for links printed on invoices. */
export function siteUrl(): string {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return process.env.SITE_URL?.replace(/\/$/, "") ?? (host ? `https://${host}` : "http://localhost:3000");
}
