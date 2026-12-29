// The PO file for the brand: the customer's rows for this brand, with the store's column rules applied,
// named with our PO number. Discontinued items are listed apart, under the others.

import { requireInternal } from "@/lib/auth";
import { back } from "@/lib/actions";
import type { PoCap } from "@/lib/caps";
import { today } from "@/lib/format";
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
  // Held while it is over the store's ordering cap, so it can't be sent by mistake.
  const { data: caps, error: capError } = await supabase.rpc("ov_brand_po_caps", { p_ids: [id], p_on: today() });
  if (capError) return new Response("The ordering cap could not be checked. Try again.", { status: 500 });
  const cap = (caps as PoCap[])[0];
  if (cap?.over_by > 0 && !cap.override_note) back(`/brand-pos/${id}`, "This PO is over the ordering cap. Allow it over the cap to get the file.");
  const { data: lines } = await supabase
    .from("brand_po_lines")
    .select("line_status, customer_po_lines(source_row, created_at)")
    .eq("brand_po_id", id)
    .order("created_at");
  const cpo = bpo.customer_pos as unknown as { source_headers: string[] | null } | null;
  const acct = bpo.store_brand_accounts as unknown as { po_columns: ColumnRule[]; po_file_type: "xlsx" | "csv" } | null;
  const rowsOf = (discontinued: boolean) =>
    (lines ?? [])
      .filter((l) => (l.line_status === "discontinued") === discontinued)
      .map((l) => (l.customer_po_lines as unknown as { source_row: Record<string, string> | null } | null)?.source_row)
      .filter((r): r is Record<string, string> => !!r);
  const active = rowsOf(false);
  const gone = rowsOf(true);
  const headers = cpo?.source_headers ?? Object.keys(active[0] ?? gone[0] ?? {});
  const type = acct?.po_file_type ?? "xlsx";
  const rules = acct?.po_columns ?? [];
  const body = await writeTable(applyColumnRules(headers, active, rules), type, bpo.our_po_number, {
    title: `Discontinued: ${gone.length} item${gone.length === 1 ? "" : "s"}`,
    rows: applyColumnRules(headers, gone, rules).rows,
  });
  const name = bpo.file_name ?? `${bpo.our_po_number}.${type}`;
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": type === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name.replace(/"/g, "")}"`,
      "Cache-Control": "no-store",
    },
  });
}
