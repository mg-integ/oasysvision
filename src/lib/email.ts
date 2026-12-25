// Pure helpers for emailing invoices (no mailbox, no network).
import type { Company, InvoiceDoc } from "@/components/invoice-document";
import { date } from "./format";
import { money } from "./money";

/** "a@shop.com; b@shop.com" -> the addresses, or the reason they can't be used. */
export function parseRecipients(input: string | null | undefined): { to: string[] } | { error: string } {
  const to = [...new Set((input ?? "").split(/[\s,;]+/).filter(Boolean))];
  if (!to.length) return { error: "The customer has no email address." };
  if (to.length > 10) return { error: "That's more than 10 email addresses." };
  for (const address of to) {
    if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>".]{2,}$/.test(address)) return { error: `${address} is not an email address.` };
    // Set aside for examples (RFC 2606): mail there always bounces.
    if (/[@.](example(\.(com|net|org))?|test|invalid)$/i.test(address)) return { error: `${address} is a placeholder address.` };
  }
  return { to };
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The email that goes with the PDF. */
export function invoiceEmail(inv: InvoiceDoc, company: Company | null, message?: string | null, payUrl?: string | null) {
  const name = company?.company_name ?? "Oasys Vision";
  const owed = /[1-9]/.test(inv.balance);
  const paragraphs = [
    // A typed message brings its own greeting.
    message || `Hello,\n\nPlease find attached invoice ${inv.invoice_number} for your PO ${inv.customer_po_number}.`,
    owed ? `Amount due: ${money(inv.balance)}\nPayment due: ${date(inv.due_date)}` : "This invoice is paid in full.",
    ...(owed && payUrl ? [`Pay online: ${payUrl}`] : []),
    "If you have any questions, just reply to this email.",
    `Thank you,\n${[name, company?.phone].filter(Boolean).join("\n")}`,
  ];
  return {
    subject: `Invoice ${inv.invoice_number} from ${name}, PO ${inv.customer_po_number}`,
    text: paragraphs.join("\n\n"),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1b2030">${paragraphs
      .map((p) => `<p>${escapeHtml(p).replace(/\r?\n/g, "<br>")}</p>`)
      .join("")}</div>`,
  };
}

/** What a mail server's refusal means, for the person who pressed the button. */
export function mailError(e: unknown): string {
  const err = e as { code?: string; response?: string; message?: string };
  switch (err.code) {
    case "EAUTH":
      return "The mailbox refused the sign-in. Its app password may have been changed or removed.";
    case "EENVELOPE":
      return `The mail server refused the address. ${err.response ?? ""}`.trim();
    case "ECONNECTION":
    case "ETIMEDOUT":
    case "ESOCKET":
    case "EDNS":
      return "The mail server couldn't be reached.";
    default:
      return err.response ?? err.message ?? "The email could not be sent.";
  }
}
