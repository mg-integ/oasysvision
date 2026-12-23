// Download an uploaded file (customer PO or brand invoice).

import { requireInternal } from "@/lib/auth";
import { loadDocument } from "@/lib/documents";
import { createClient } from "@/lib/supabase/server";

export async function GET(_req: Request, { params }: RouteContext<"/documents/[id]">) {
  await requireInternal();
  const { id } = await params;
  const doc = await loadDocument(await createClient(), id);
  if (!doc) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(doc.data), {
    headers: {
      "Content-Type": doc.content_type || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${doc.file_name.replace(/"/g, "")}"`,
      "Cache-Control": "no-store",
    },
  });
}
