"use server";

// Deleting records. The database works out what goes with each record and what stands in the way
// (ov_delete_preview), and does the delete (ov_delete_record), refusing if anything changed in between.

import { isAdmin, requireInternal } from "@/lib/auth";
import { back, dbMessage, done, str } from "@/lib/actions";
import type { DeletePreview } from "@/lib/delete";
import { createClient } from "@/lib/supabase/server";

export async function previewDelete(kind: string, id: string): Promise<DeletePreview | { error: string }> {
  const profile = await requireInternal();
  if (!isAdmin(profile)) return { error: "Only the owner or partner can delete records." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ov_delete_preview", { p_kind: kind, p_id: id });
  if (error) return { error: dbMessage(error) };
  return data as DeletePreview;
}

/** A path inside the app, never another site. */
function local(path: string | null): string {
  return path && /^\/(?![/\\])/.test(path) ? path : "/";
}

export async function deleteRecord(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const { error } = await supabase.rpc("ov_delete_record", {
    p_kind: str(form, "kind"),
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
