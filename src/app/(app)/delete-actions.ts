"use server";

// Deleting records. The database works out what goes with each record and what stands in the way
// (ov_delete_preview), and does the delete (ov_delete_record), refusing if anything changed in between.

import { isAdmin, requireInternal } from "@/lib/auth";
import { back, dbMessage, done, str } from "@/lib/actions";
import type { DeleteKind, DeletePreview } from "@/lib/delete";
import { createClient } from "@/lib/supabase/server";

export async function previewDelete(kind: DeleteKind, id: string): Promise<DeletePreview | { error: string }> {
  const profile = await requireInternal();
  if (!isAdmin(profile)) return { error: "Only the owner or partner can delete records." };
  // A shipment holds nothing else: its invoices stay.
  if (kind === "customer_shipment") return { removes: [], blockers: [], touches: [], token: "" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ov_delete_preview", { p_kind: kind, p_id: id });
  if (error) return { error: dbMessage(error) };
  const preview = data as DeletePreview;
  const invoices = preview.removes.filter((r) => r.kind === "invoice").map((r) => r.id);
  if (kind === "invoice") invoices.push(id);
  return { ...preview, removes: [...preview.removes, ...(await emptiedShipments(supabase, invoices))] };
}

/** Shipments that go because every invoice on them does (ov_drop_empty_shipment in the database). */
async function emptiedShipments(
  supabase: Awaited<ReturnType<typeof createClient>>,
  invoiceIds: string[],
): Promise<DeletePreview["removes"]> {
  if (!invoiceIds.length) return [];
  const { data: links } = await supabase.from("customer_shipment_invoices").select("customer_shipment_id").in("invoice_id", invoiceIds);
  if (!links?.length) return [];
  const { data: shipments } = await supabase
    .from("customer_shipments")
    .select("id, shipment_number, tracking_number, customer_shipment_invoices(invoice_id)")
    .in("id", [...new Set(links.map((l) => l.customer_shipment_id))]);
  return (shipments ?? [])
    .filter((s) => s.customer_shipment_invoices.every((l) => invoiceIds.includes(l.invoice_id)))
    .map((s) => ({
      kind: "customer_shipment" as const,
      id: s.id,
      name: s.shipment_number,
      detail: s.tracking_number ?? undefined,
    }));
}

/** A path inside the app, never another site. */
function local(path: string | null): string {
  return path && /^\/(?![/\\])/.test(path) ? path : "/";
}

export async function deleteRecord(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const kind = str(form, "kind");
  const { error } =
    kind === "customer_shipment"
      ? await supabase.rpc("ov_delete_customer_shipment", { p_id: str(form, "id") })
      : await supabase.rpc("ov_delete_record", { p_kind: kind, p_id: str(form, "id"), p_token: str(form, "token") });
  if (error) back(local(str(form, "here")), dbMessage(error));
  done(local(str(form, "after")), `${str(form, "name") ?? "Record"} deleted.`);
}

export async function createMissingBrandPos(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "customer_po_id")!;
  const { data, error } = await supabase.rpc("ov_create_missing_brand_pos", { p_customer_po_id: id });
  if (error) back(`/orders/${id}`, dbMessage(error));
  done(`/orders/${id}`, data === 1 ? "Brand PO created." : `${data} brand POs created.`);
}
