// An uploaded file (customer PO or brand invoice): downloaded, or with ?view=1 a PDF opens in the browser.

import { requireInternal } from "@/lib/auth";
import { loadDocument } from "@/lib/documents";
import { createClient } from "@/lib/supabase/server";

export async function GET(req: Request, { params }: RouteContext<"/documents/[id]">) {
  await requireInternal();
  const { id } = await params;
  const doc = await loadDocument(await createClient(), id);
  if (!doc) return new Response("Not found", { status: 404 });
  // Only PDFs open in place, always as a PDF: an uploaded file must never run as a page of this site.
  const inline = new URL(req.url).searchParams.get("view") === "1" && /\.pdf$/i.test(doc.file_name);
  const plain = doc.file_name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return new Response(new Uint8Array(doc.data), {
    headers: {
      "Content-Type": inline ? "application/pdf" : doc.content_type || "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(doc.file_name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16))}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
