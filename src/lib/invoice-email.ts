import "server-only";
import { invoiceEmail, mailError, parseRecipients } from "./email";
import { loadInvoice } from "./invoice-data";
import { renderInvoicePdf } from "./invoice-pdf";
import { mailReady, sendMail } from "./mailer";
import { siteUrl } from "./pay";
import { createClient } from "./supabase/server";

/** Mail programs need a full address, and most can't show SVG. */
export const emailLogo = () => `${siteUrl()}/brand/oasys-vision-two-color-600px.png`;

/** Emails the customer's copy as a PDF and keeps a record of the try. Never throws: the caller tells the user. */
export async function emailInvoice(
  id: string,
  recipients: string | null | undefined,
  message?: string | null,
): Promise<{ sentTo: string } | { error: string }> {
  if (!mailReady()) return { error: "The office mailbox isn't connected yet." };
  const parsed = parseRecipients(recipients);
  let refused: string[] = [];
  let error: string | null = "error" in parsed ? parsed.error : null;
  if ("to" in parsed) {
    try {
      const data = await loadInvoice(id);
      if (!data) return { error: "Invoice not found." };
      const { inv, company, payUrl } = data;
      const info = await sendMail({
        fromName: company?.company_name ?? "Oasys Vision",
        to: parsed.to,
        ...invoiceEmail(inv, company, { message, payUrl, logoUrl: emailLogo() }),
        attachments: [
          { filename: `Invoice ${inv.invoice_number}.pdf`, content: await renderInvoicePdf(data), contentType: "application/pdf" },
        ],
      });
      // Some of several addresses can be refused while the rest go through.
      refused = (info.rejected ?? []).map(String);
      if (refused.length) {
        await record(id, refused.join(", "), "The mail server refused the address.");
        parsed.to = parsed.to.filter((a) => !refused.includes(a));
      }
    } catch (e) {
      console.error(`Emailing invoice ${id}:`, e);
      error = mailError(e);
    }
  }
  const sentTo = "to" in parsed ? parsed.to.join(", ") : (recipients ?? "");
  const saved = await record(id, sentTo, error);
  if (error) return { error };
  if (!saved) return { error: `It was emailed to ${sentTo}, but that couldn't be saved here. Don't send it again.` };
  return { sentTo: refused.length ? `${sentTo} (${refused.join(", ")} was refused)` : sentTo };
}

/** Emails an invoice that was just issued to its customer. Null if automatic emails are off or can't be sent yet. */
export async function emailNewInvoice(id: string) {
  if (!mailReady()) return null;
  const supabase = await createClient();
  const [{ data: company }, { data: inv }] = await Promise.all([
    supabase.from("company_settings").select("auto_email_invoices").maybeSingle(),
    supabase.from("customer_invoices").select("customers(email)").eq("id", id).single(),
  ]);
  if (!company?.auto_email_invoices) return null;
  return emailInvoice(id, (inv?.customers as unknown as { email: string | null } | null)?.email);
}

async function record(invoiceId: string, sentTo: string, error: string | null) {
  const supabase = await createClient();
  const { error: failed } = await supabase.from("invoice_emails").insert({ invoice_id: invoiceId, sent_to: sentTo, error });
  if (failed) console.error(`Recording the email of invoice ${invoiceId}:`, failed.message);
  return !failed;
}
