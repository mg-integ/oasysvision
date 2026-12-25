import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { PageHead, Table } from "@/components/ui";
import { loadDocument } from "@/lib/documents";
import { guessColumns, IMPORT_FIELDS, savedColumnsFit, type ImportColumns } from "@/lib/import";
import { readTable } from "@/lib/sheets";
import { createClient } from "@/lib/supabase/server";
import { importWithColumns } from "../../../flow-actions";

export const metadata = { title: "Confirm the columns" };

export default async function ColumnsPage({ searchParams }: PageProps<"/orders/new/columns">) {
  const sp = await searchParams;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const supabase = await createClient();
  const doc = await loadDocument(supabase, get("doc"));
  if (!doc) notFound();
  let table;
  let readError: string | null = null;
  try {
    table = await readTable(doc.data, doc.file_name);
  } catch (e) {
    readError = e instanceof Error ? e.message : String(e);
  }
  const [{ data: customer }, { data: stores }, { data: brands }] = await Promise.all([
    supabase.from("customers").select("id, company_name, import_columns").eq("id", get("customer")).single(),
    supabase.from("stores").select("id, name").eq("active", true).order("name"),
    supabase.from("brands").select("id, name").eq("active", true).order("name"),
  ]);
  if (!customer) notFound();
  const headers = table?.headers ?? [];
  const cols: ImportColumns = savedColumnsFit(customer.import_columns as ImportColumns, headers) ?? guessColumns(headers);

  return (
    <>
      <PageHead
        back={{ href: "/orders/new", label: "Upload a customer PO" }}
        title="Confirm the columns"
        sub={`${customer.company_name} · ${doc.file_name}`}
      />
      <Flash searchParams={searchParams} />
      {readError ? (
        <div className="flash error">{readError}</div>
      ) : (
        <form action={importWithColumns} className="form">
          <input type="hidden" name="doc" value={doc.id} />
          <input type="hidden" name="customer_id" value={customer.id} />
          <div className="card form">
            <div className="row">
              <label>
                Customer&apos;s PO number
                <input name="po_number" defaultValue={get("po")} required />
              </label>
              <label>
                PO date
                <input type="date" name="po_date" defaultValue={get("date")} required />
              </label>
              <label>
                Store placing the order
                <select name="store_id" defaultValue={get("store")} required>
                  {stores?.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <h3>Which column holds what?</h3>
            <div className="row">
              {IMPORT_FIELDS.map((f) => (
                <label key={f.key}>
                  {f.label}
                  <select name={`col_${f.key}`} defaultValue={cols[f.key] ?? ""} required={f.required}>
                    <option value="">{f.required ? "Choose…" : "None"}</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="row">
              <label>
                No brand column? Every row is this brand
                <select name="fixed_brand_id" defaultValue="">
                  <option value="">(use the brand column)</option>
                  {brands?.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="note">
              These columns are remembered for {customer.company_name}&apos;s next file. Every column is kept with the order, so the
              brand&apos;s file can use any of them.
            </p>
            <div>
              <SubmitButton>Import {table!.rows.length} rows</SubmitButton>
            </div>
          </div>
          <div className="card">
            <h2>First rows of the file</h2>
            <Table>
              <thead>
                <tr>
                  {headers.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table!.rows.slice(0, 5).map((r, i) => (
                  <tr key={i}>
                    {headers.map((h) => (
                      <td key={h}>{r[h]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </form>
      )}
    </>
  );
}
