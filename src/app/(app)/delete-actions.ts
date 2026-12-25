"use server";

// Deleting records. The database works out what goes with each record and what stands in the way
// (ov_delete_preview), and does the delete (ov_delete_record), refusing if anything changed in between.
// Customers, stores, brands and manufacturers have their own pair (ov_record_delete_preview, ov_record_delete).

import { isAdmin, requireInternal } from "@/lib/auth";
import { back, dbMessage, done, local, str } from "@/lib/actions";
import type { DeletePreview } from "@/lib/delete";
import { isRecordKind, type RecordPreview } from "@/lib/records";
import { createClient } from "@/lib/supabase/server";

export async function previewDelete(kind: string, id: string): Promise<DeletePreview | RecordPreview | { error: string }> {
  const profile = await requireInternal();
  if (!isAdmin(profile)) return { error: "Only the owner or partner can delete records." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(isRecordKind(kind) ? "ov_record_delete_preview" : "ov_delete_preview", { p_kind: kind, p_id: id });
  if (error) return { error: dbMessage(error) };
  return data as DeletePreview | RecordPreview;
}

export async function deleteRecord(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const kind = str(form, "kind") ?? "";
  const { error } = await supabase.rpc(isRecordKind(kind) ? "ov_record_delete" : "ov_delete_record", {
    p_kind: kind,
    p_id: str(form, "id"),
    p_token: str(form, "token"),
  });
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
