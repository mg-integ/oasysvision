// The PO file for the brand: the customer's rows for this brand, with the store's column rules applied,
// named with our PO number.

import { requireInternal } from "@/lib/auth";
import { applyColumnRules, writeTable, type ColumnRule } from "@/lib/sheets";
import { createClient } from "@/lib/supabase/server";

export async function GET(_req: Request, { params }: RouteContext<"/brand-pos/[id]/file">) {
  await requireInternal();
  const { id } = await params;
  const supabase = await createClient();
  const { data: bpo } = await supabase
    .from("brand_pos")
    .select("our_po_number, file_name, customer_pos(source_headers), store_brand_accounts(po_columns, po_file_type)")
    .eq("id", id)
    .single();
  if (!bpo) return new Response("Not found", { status: 404 });
  const { data: lines } = await supabase
    .from("brand_po_lines")
    .select("customer_po_lines(source_row, created_at)")
    .eq("brand_po_id", id)
    .order("created_at");
  const cpo = bpo.customer_pos as unknown as { source_headers: string[] | null } | null;
  const acct = bpo.store_brand_accounts as unknown as { po_columns: ColumnRule[]; po_file_type: "xlsx" | "csv" } | null;
  const rows = (lines ?? [])
    .map((l) => (l.customer_po_lines as unknown as { source_row: Record<string, string> | null } | null)?.source_row)
    .filter((r): r is Record<string, string> => !!r);
  const headers = cpo?.source_headers ?? Object.keys(rows[0] ?? {});
  const type = acct?.po_file_type ?? "xlsx";
  const table = applyColumnRules(headers, rows, acct?.po_columns ?? []);
  const body = await writeTable(table, type, bpo.our_po_number);
  const name = bpo.file_name ?? `${bpo.our_po_number}.${type}`;
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": type === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name.replace(/"/g, "")}"`,
      "Cache-Control": "no-store",
    },
  });
}
