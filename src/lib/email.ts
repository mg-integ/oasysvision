// Pure helpers for emailing invoices (no mailbox, no network).
import { isNonZero, type Company, type InvoiceDoc } from "@/components/invoice-document";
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

/** The wording of the invoice email, as saved in Settings. Empty = the standard wording below. */
export type EmailTemplate = {
  invoice_email_subject?: string | null;
  invoice_email_message?: string | null;
  invoice_email_closing?: string | null;
};
export const standardEmail = {
  subject: "Invoice {invoice number} from {company}, PO {PO number}",
  message: "Hello,\n\nPlease find attached invoice {invoice number} for your PO {PO number}.",
  closing: "If you have any questions, just reply to this email.\n\nThank you,\n{company}",
};
export const emailFields = ["{invoice number}", "{PO number}", "{customer}", "{invoice total}", "{amount due}", "{due date}", "{company}"];

/** The first {field} in the wording that the app can't fill in, so a typo never reaches a customer. */
export const unknownField = (text: string | null) =>
  (text ?? "").match(/\{[^{}]*\}/g)?.find((f) => !emailFields.some((k) => k.toLowerCase() === f.toLowerCase())) ?? null;

const companyName = (company: Company | null) => company?.company_name ?? "Oasys Vision";

function fill(text: string, inv: InvoiceDoc, company: Company | null) {
  const values: Record<string, string> = {
    "{invoice number}": inv.invoice_number,
    "{po number}": inv.customer_po_number,
    "{customer}": inv.customer,
    "{invoice total}": money(inv.total),
    "{amount due}": money(inv.balance),
    "{due date}": date(inv.due_date),
    "{company}": companyName(company),
  };
  return text.replace(/\{[^{}]*\}/g, (f) => values[f.toLowerCase()] ?? f);
}

/** The message above the closing, ready to send or to change for one email. */
export const emailMessage = (inv: InvoiceDoc, company: (Company & EmailTemplate) | null) =>
  fill(company?.invoice_email_message || standardEmail.message, inv, company);

/** The email that goes with the PDF: the amount and a pay button on top, then the wording. */
export function invoiceEmail(
  inv: InvoiceDoc,
  company: (Company & EmailTemplate) | null,
  { message, payUrl, logoUrl }: { message?: string | null; payUrl?: string | null; logoUrl?: string | null } = {},
) {
  const name = companyName(company);
  const owed = isNonZero(inv.balance);
  const body = message || emailMessage(inv, company);
  const closing = fill(company?.invoice_email_closing || standardEmail.closing, inv, company);
  const rows: [string, string][] = [
    ["Invoice number", inv.invoice_number],
    ["PO number", inv.customer_po_number],
    ["Due date", date(inv.due_date)],
    ["Invoice total", money(inv.total)],
    ...(isNonZero(inv.paid) ? [["Paid", `-${money(inv.paid)}`] as [string, string]] : []),
    ...(isNonZero(inv.credited) ? [["Credits", `-${money(inv.credited)}`] as [string, string]] : []),
    ["Balance due", money(inv.balance)],
  ];
  const text = [
    body,
    rows.map(([k, v]) => `${k}: ${v}`).join("\n"),
    ...(owed ? (payUrl ? [`Pay online: ${payUrl}`] : []) : ["This invoice is paid in full."]),
    closing,
  ].join("\n\n");

  const paragraphs = (s: string) =>
    s
      .split(/\r?\n\s*\r?\n/)
      .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\r?\n/g, "<br>")}</p>`)
      .join("");
  // Tables and inline styles, because mail programs ignore most other layout.
  const html = `<div style="background:#f4f5f8;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#10162b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;color:#10162b;border:1px solid #e3e5ec">
<tr><td style="padding:24px 32px;border-bottom:1px solid #e3e5ec">${
    logoUrl
      ? `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(name)}" width="200" style="display:block;border:0;width:200px;height:auto;font-size:20px;font-weight:bold">`
      : `<b style="font-size:20px">${escapeHtml(name)}</b>`
  }</td></tr>
<tr><td align="center" style="padding:32px;background:#f8f9fc;border-bottom:1px solid #e3e5ec">
<div style="font-size:14px;color:#636a7c">${owed ? `Due ${escapeHtml(date(inv.due_date))}` : "Paid in full"}</div>
<div style="font-size:36px;line-height:1.3;font-weight:bold">${escapeHtml(money(owed ? inv.balance : inv.total))}</div>
<div style="font-size:14px;color:#636a7c">Invoice ${escapeHtml(inv.invoice_number)}</div>${
    owed && payUrl
      ? `
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px auto 0"><tr><td style="background:#2f5bff;border-radius:6px"><a href="${escapeHtml(payUrl)}" style="display:inline-block;padding:13px 36px;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none">Review and pay</a></td></tr></table>`
      : ""
  }
</td></tr>
<tr><td style="padding:28px 32px 8px">${paragraphs(body)}</td></tr>
<tr><td style="padding:0 32px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e3e5ec;color:#10162b;font-size:14px">${rows
    .map(([k, v], i) => {
      const style = `padding:9px 0;border-bottom:1px solid #e3e5ec${i === rows.length - 1 ? ";font-weight:bold" : ""}`;
      return `<tr><td style="${style}">${k}</td><td align="right" style="${style}">${escapeHtml(v)}</td></tr>`;
    })
    .join("")}</table></td></tr>
<tr><td style="padding:0 32px 18px">${paragraphs(closing)}</td></tr>
</table></div>`;
  return {
    subject: fill(company?.invoice_email_subject || standardEmail.subject, inv, company).replace(/\s+/g, " "),
    text,
    html,
  };
}

/** The email with a person's link to set their password, when they're added or have forgotten it. */
export function userLinkEmail({ name, addedBy, url, isNew, days }: { name: string; addedBy: string; url: string; isNew: boolean; days: number }) {
  const intro = isNew
    ? `${addedBy} added you to the Oasys Vision app. Choose a password to start using it.`
    : "Here is your link to choose a new password for the Oasys Vision app.";
  const button = isNew ? "Set your password" : "Choose a new password";
  const end = `The link works once, for ${days === 1 ? "1 day" : `${days} days`}. If you didn't expect this email, you can ignore it.`;
  return {
    subject: isNew ? "Your Oasys Vision login" : "Choose a new Oasys Vision password",
    text: [`Hello ${name},`, intro, `${button}: ${url}`, end].join("\n\n"),
    html: `<div style="padding:24px 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#10162b">
<p style="margin:0 0 14px">Hello ${escapeHtml(name)},</p>
<p style="margin:0 0 20px">${escapeHtml(intro)}</p>
<p style="margin:0 0 20px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 28px;background:#2f5bff;border-radius:6px;color:#ffffff;font-weight:bold;text-decoration:none">${button}</a></p>
<p style="margin:0;color:#636a7c;font-size:13px">${end}</p>
</div>`,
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
