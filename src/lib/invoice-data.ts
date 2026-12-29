import type { EmailTemplate } from "@/lib/email";
import { siteUrl } from "@/lib/pay";
import { stripeReady } from "@/lib/stripe";
import { createClient } from "@/lib/supabase/server";
import type { BillTo, Company, InvoiceDoc, InvoiceDocLine } from "@/components/invoice-document";

export async function loadInvoice(id: string) {
  const supabase = await createClient();
  const [{ data: inv }, { data: lines }, { data: company }, { data: raw }, { data: link }] = await Promise.all([
    supabase.from("v_invoices").select("*").eq("id", id).single(),
    supabase.from("v_invoice_lines").select("*").eq("invoice_id", id).order("line_no"),
    supabase.from("company_settings").select("*").maybeSingle(),
    supabase.from("customer_invoices").select("notes, customers(company_name, billing_address, email)").eq("id", id).single(),
    supabase.from("invoice_pay_links").select("token").eq("invoice_id", id).maybeSingle(),
  ]);
  if (!inv || !raw) return null;
  const cust = raw.customers as unknown as { company_name: string; billing_address: string | null; email: string | null } | null;
  const billTo: BillTo = {
    company_name: cust?.company_name ?? "",
    billing_address: cust?.billing_address ?? null,
  };
  return {
    inv: inv as InvoiceDoc & Record<string, unknown> & { id: string; status: string; customer_id: string; customer_po_id: string; receiving_id: string; emailed_at: string | null },
    lines: (lines ?? []) as (InvoiceDocLine & { qty_returnable: number; creditable_amount: string; tax_amount: string })[],
    company: company as (Company & EmailTemplate) | null,
    billTo,
    customerEmail: cust?.email ?? null,
    notes: raw.notes as string | null,
    payUrl: link && company?.online_payments_enabled && stripeReady() ? `${siteUrl()}/pay/${link.token}` : null,
  };
}

/** Browsers use the page title as the file name when an invoice is saved as PDF. */
export async function invoiceTitle(id: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("customer_invoices").select("invoice_number").eq("id", id).maybeSingle();
  return data ? `Invoice ${data.invoice_number}` : "Invoice";
}
