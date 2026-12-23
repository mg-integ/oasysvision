// Uploaded files (customer POs, brand invoices) are kept in the database with the order they belong to.

import type { SupabaseClient } from "@supabase/supabase-js";

export const MAX_UPLOAD_BYTES = 4_000_000;

export async function saveDocument(
  supabase: SupabaseClient,
  kind: "customer_po" | "brand_invoice",
  file: File,
): Promise<{ id: string; data: Buffer }> {
  if (!file || file.size === 0) throw new Error("Choose a file to upload.");
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("That file is too large (4 MB at most).");
  const data = Buffer.from(await file.arrayBuffer());
  const { data: row, error } = await supabase
    .from("documents")
    .insert({ kind, file_name: file.name, content_type: file.type || null, size_bytes: file.size, data: "\\x" + data.toString("hex") })
    .select("id")
    .single();
  if (error || !row) throw new Error(error?.message ?? "The file could not be saved.");
  return { id: row.id as string, data };
}

export async function loadDocument(
  supabase: SupabaseClient,
  id: string,
): Promise<{ id: string; file_name: string; content_type: string | null; data: Buffer } | null> {
  const { data: row } = await supabase.from("documents").select("id, file_name, content_type, data").eq("id", id).maybeSingle();
  if (!row) return null;
  const hex = String(row.data).replace(/^\\x/, "");
  return { id: row.id, file_name: row.file_name, content_type: row.content_type, data: Buffer.from(hex, "hex") };
}
