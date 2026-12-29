"use server";

// Changes to several ticked rows at once. Each row goes through the same database function as its own page uses,
// so the same rules apply; one row being refused doesn't stop the others, and the message names it.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdmin, requireInternal } from "@/lib/auth";
import { back, dbMessage, local, str } from "@/lib/actions";
import { countOf, failureText, type Failure, type Noun } from "@/lib/bulk";
import type { DeletePreview } from "@/lib/delete";
import { lineLabel } from "@/lib/format";
import { emailNewInvoice } from "@/lib/invoice-email";
import { sumMoney } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export type PreviewResult = DeletePreview | { error: string };

type Target = { value: string; name: string };

function targets(form: FormData): Target[] {
  const names = form.getAll("target_name").map(String);
  const found = form.getAll("target").map((v, i) => ({ value: String(v), name: names[i] ?? "" }));
  if (!found.length) back(local(str(form, "here")), "Tick at least one to change.");
  return found;
}

/** Splits a list, so an address or a burst of requests doesn't grow with the number of ticked rows. */
function chunks<T>(xs: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size));
}

/** Back to the list, saying what changed and what didn't. */
function finish(form: FormData, ok: string | null, failed: Failure[], noun: Noun, warning?: string): never {
  revalidatePath("/", "layout");
  const params = new URLSearchParams();
  if (ok) params.set("ok", ok);
  const error = [failureText(failed, noun), warning].filter(Boolean).join(" ");
  if (error) params.set("error", error);
  const here = local(str(form, "here"));
  redirect(`${here}${here.includes("?") ? "&" : "?"}${params}`);
}

// ---- Deleting --------------------------------------------------------------

/** What deleting each record would do, in the order asked. */
export async function previewDeletes(kind: string, ids: string[]): Promise<PreviewResult[] | { error: string }> {
  const profile = await requireInternal();
  if (!isAdmin(profile)) return { error: "Only the owner or partner can delete records." };
  const supabase = await createClient();
  const results: PreviewResult[] = [];
  for (const some of chunks(ids, 10)) {
    results.push(
      ...(await Promise.all(
        some.map(async (id) => {
          const { data, error } = await supabase.rpc("ov_delete_preview", { p_kind: kind, p_id: id });
          return error ? { error: dbMessage(error) } : (data as DeletePreview);
        }),
      )),
    );
  }
  return results;
}

export async function deleteRecords(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const tokens = form.getAll("token").map(String);
  const failed: Failure[] = [];
  const list = targets(form);
  for (const [i, t] of list.entries()) {
    const { error } = await supabase.rpc("ov_delete_record", { p_kind: str(form, "kind"), p_id: t.value, p_token: tokens[i] });
    if (error) failed.push({ name: t.name, reason: dbMessage(error) });
  }
  const noun: Noun = [str(form, "one") ?? "record", str(form, "many") ?? "records"];
  const n = list.length - failed.length;
  finish(form, n ? `${countOf(n, noun)} deleted.` : null, failed, noun);
}

// ---- Brand POs -------------------------------------------------------------

/** Each target is a brand PO's id. */
export async function submitBrandPos(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const failed: Failure[] = [];
  const list = targets(form);
  for (const t of list) {
    const { error } = await supabase.rpc("ov_submit_brand_po", { p_brand_po_id: t.value, p_submitted_on: str(form, "submitted_on") });
    if (error) failed.push({ name: t.name, reason: dbMessage(error) });
  }
  const noun: Noun = ["brand PO", "brand POs"];
  const n = list.length - failed.length;
  finish(form, n ? `${countOf(n, noun)} marked submitted.` : null, failed, noun);
}

/** Each target is a brand PO's id. */
export async function confirmBrandPos(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const failed: Failure[] = [];
  const list = targets(form);
  for (const t of list) {
    const { error } = await supabase.rpc("ov_confirm_brand_po", { p_brand_po_id: t.value, p_confirmed_on: str(form, "confirmed_on") });
    if (error) failed.push({ name: t.name, reason: dbMessage(error) });
  }
  const noun: Noun = ["brand PO", "brand POs"];
  const n = list.length - failed.length;
  finish(form, n ? `${countOf(n, noun)} marked confirmed.` : null, failed, noun);
}

// ---- Back orders -----------------------------------------------------------

const FRAMES: Noun = ["back order", "back orders"];

/** Each target is "brand PO id:line id". */
export async function setBackOrderStatuses(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const status = str(form, "status");
  const byPo = new Map<string, Target[]>();
  const list = targets(form);
  for (const t of list) {
    const [po, line] = t.value.split(":");
    byPo.set(po, [...(byPo.get(po) ?? []), { value: line, name: t.name }]);
  }
  const failed: Failure[] = [];
  for (const [po, lines] of byPo) {
    const { error } = await supabase.rpc("ov_set_line_statuses", {
      p_brand_po_id: po,
      p_lines: lines.map((l) => ({ brand_po_line_id: l.value, status, note: str(form, "note") })),
    });
    if (error) failed.push(...lines.map((l) => ({ name: l.name, reason: dbMessage(error) })));
  }
  const n = list.length - failed.length;
  finish(form, n ? `${countOf(n, FRAMES)} changed to ${lineLabel(status)}.` : null, failed, FRAMES);
}

/** Each target is "line id:open frames", the number shown when it was ticked. */
export async function closeBackOrders(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const failed: Failure[] = [];
  const list = targets(form);
  for (const t of list) {
    const [line, quantity] = t.value.split(":");
    const { error } = await supabase.rpc("ov_close_back_order", {
      p_brand_po_line_id: line,
      p_quantity: Number.parseInt(quantity, 10),
      p_reason: str(form, "reason"),
      p_note: str(form, "note"),
      p_closed_on: null,
    });
    if (error) failed.push({ name: t.name, reason: dbMessage(error) });
  }
  const n = list.length - failed.length;
  finish(form, n ? `${countOf(n, FRAMES)} closed.` : null, failed, FRAMES);
}

// ---- Shipments -------------------------------------------------------------

const SHIPMENTS: Noun = ["shipment", "shipments"];

/** Each target is a shipment's (receiving's) id. */
export async function shipReceivings(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const failed: Failure[] = [];
  const list = targets(form);
  for (const t of list) {
    const { error } = await supabase.rpc("ov_ship_receiving", {
      p_receiving_id: t.value,
      p_shipped_on: str(form, "shipped_on"),
      p_carrier: str(form, "carrier"),
      p_tracking_number: str(form, "tracking_number"),
      p_notes: null,
    });
    if (error) failed.push({ name: t.name, reason: dbMessage(error) });
  }
  const n = list.length - failed.length;
  finish(form, n ? `${countOf(n, SHIPMENTS)} marked shipped.` : null, failed, SHIPMENTS);
}

/** Issues one invoice per ticked shipment, with no shipping charge. */
export async function createInvoices(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const failed: Failure[] = [];
  const list = targets(form);
  let issued = 0;
  let emailed = 0;
  const unsent: string[] = [];
  for (const t of list) {
    const { data, error } = await supabase.rpc("ov_create_invoice", {
      p_receiving_id: t.value,
      p_invoice_date: str(form, "invoice_date"),
      p_shipping_amount: "0",
      p_notes: null,
    });
    if (error) {
      failed.push({ name: t.name, reason: dbMessage(error) });
      continue;
    }
    issued++;
    const sent = await emailNewInvoice(data);
    if (sent && "sentTo" in sent) emailed++;
    else if (sent) unsent.push(`${t.name}: ${sent.error}`);
  }
  const ok = issued ? `${countOf(issued, ["invoice", "invoices"])} issued${emailed ? `, ${emailed} emailed` : ""}.` : null;
  const more = unsent.length > 3 ? ` And ${unsent.length - 3} more.` : "";
  finish(form, ok, failed, SHIPMENTS, unsent.length ? `Issued but not emailed: ${unsent.slice(0, 3).join(" ")}${more}` : undefined);
}

// ---- Invoices --------------------------------------------------------------

/** Records the ticked invoices as paid in full: one payment per customer. Each target is "invoice id:balance",
 *  the balance shown when it was ticked, so a balance that changed since is refused rather than paid unseen. */
export async function payInvoices(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const list = targets(form).map((t) => {
    const [id, shown] = t.value.split(":");
    return { id, shown, name: t.name };
  });
  const current = new Map<string, { customer_id: string; balance: string }>();
  for (const some of chunks(list, 50)) {
    const { data, error } = await supabase
      .from("v_invoices")
      .select("id, customer_id, balance")
      .in(
        "id",
        some.map((i) => i.id),
      );
    if (error) back(local(str(form, "here")), dbMessage(error));
    for (const i of data ?? []) current.set(i.id, i);
  }
  const failed: Failure[] = [];
  const byCustomer = new Map<string, typeof list>();
  for (const i of list) {
    const now = current.get(i.id);
    if (!now || now.balance !== i.shown) failed.push({ name: i.name, reason: "Its balance changed. Check it and try again" });
    else byCustomer.set(now.customer_id, [...(byCustomer.get(now.customer_id) ?? []), i]);
  }
  for (const [customer, invoices] of byCustomer) {
    const { error } = await supabase.rpc("ov_record_customer_payment", {
      p_customer_id: customer,
      p_received_on: str(form, "received_on"),
      p_method: str(form, "method"),
      p_amount: sumMoney(invoices.map((i) => i.shown)),
      p_card_surcharge: "0",
      p_reference: str(form, "reference"),
      p_notes: null,
      p_allocations: invoices.map((i) => ({ invoice_id: i.id, amount: i.shown })),
    });
    if (error) failed.push(...invoices.map((i) => ({ name: i.name, reason: dbMessage(error) })));
  }
  const noun: Noun = ["invoice", "invoices"];
  const n = list.length - failed.length;
  finish(form, n ? `${countOf(n, noun)} marked paid.` : null, failed, noun);
}
