// Upcoming bills: what a brand invoice asks to be paid and when. Amounts are split and added in the database.

import { back, str } from "./actions";
import type { InvoiceBill } from "./invoice-parse";
import { parseAmount } from "./money";
import { dueDates, parseDate, parseTerms } from "./terms";

export type BillSummary = { brand_id: string | null; brand: string; bucket: BillBucket; balance: string; parts: number };

export type BillBucket = "overdue" | "week" | "month" | "later" | "no_date";

export type BillDue = {
  id: string;
  brand_bill_id: string;
  due_date: string | null;
  amount: string;
  paid_on: string | null;
  reference: string | null;
  part: number;
  parts: number;
  invoice_number: string | null;
  invoice_date: string;
  terms: string | null;
  bill_amount: string;
  amount_printed: boolean;
  store_id: string;
  store: string;
  brand_id: string;
  brand: string;
  account_number: string | null;
  days_left: number | null;
  bucket: BillBucket | "paid";
};

export type BillStart = { invoiceDate: string; terms: string; dates: string[]; total: string };

/** What the receive form starts with: the invoice's own terms, else the brand's usual ones. */
export function billStart(read: InvoiceBill | null, usualTerms: string | null): BillStart & { note: string } {
  const invoiceDate = read?.invoiceDate ?? "";
  const terms = read?.terms ?? (read?.dueDate ? "" : (usualTerms ?? ""));
  const parsed = parseTerms(terms);
  // A split has several due dates and the invoice prints one at most; otherwise the printed date is the one.
  const dates = read?.dueDate && (parsed?.days.length ?? 1) === 1 ? [read.dueDate] : dueDates(invoiceDate, parsed);
  const note = !read
    ? ""
    : read.terms || read.dueDate
      ? "Read from the invoice; check it."
      : usualTerms
        ? "The invoice's terms couldn't be read, so these are the brand's usual ones."
        : "The invoice's terms couldn't be read; enter them.";
  return { invoiceDate, terms, dates, total: read?.total ?? "", note };
}

/** The bill fields of a form, for the database. */
export function readBill(form: FormData, here: string) {
  const total = str(form, "bill_total");
  const amount = parseAmount(total);
  if (total && (amount === null || amount.startsWith("-"))) back(here, "The invoice total isn't an amount.");
  return {
    invoice_date: parseDate(str(form, "invoice_date")),
    terms: str(form, "bill_terms"),
    due_dates: form.getAll("due_date").map(String).filter(Boolean),
    total: amount,
  };
}
