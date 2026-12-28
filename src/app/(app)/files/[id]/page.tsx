import { notFound } from "next/navigation";
import { Empty, PageHead, Table } from "@/components/ui";
import { loadDocument } from "@/lib/documents";
import { date } from "@/lib/format";
import { readTable, type Table as Sheet } from "@/lib/sheets";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "File" };

const MAX_ROWS = 1000;

/** An uploaded file (customer PO or brand invoice), shown in the app: a PDF as it is, a spreadsheet as a table. */
export default async function FilePage({ params }: PageProps<"/files/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const doc = await loadDocument(supabase, id);
  if (!doc) notFound();
  const [{ data: orders }, { data: receivings }] = await Promise.all([
    supabase.from("customer_pos").select("id, po_number").eq("document_id", id).limit(1),
    supabase.from("receivings").select("id, received_on").eq("document_id", id).limit(1),
  ]);
  const back = orders?.[0]
    ? { href: `/orders/${orders[0].id}`, label: `Customer PO ${orders[0].po_number}` }
    : receivings?.[0]
      ? { href: `/receivings/${receivings[0].id}`, label: `Shipment of ${date(receivings[0].received_on)}` }
      : { href: "/receive", label: "Receive a brand invoice" };

  const pdf = /\.pdf$/i.test(doc.file_name);
  let sheet: Sheet | null = null;
  let problem: string | null = null;
  if (!pdf) {
    try {
      sheet = await readTable(doc.data, doc.file_name);
    } catch {
      problem = "This file can't be shown here. Download it to open it.";
    }
  }

  return (
    <>
      <PageHead
        back={back}
        title={doc.file_name}
        sub={sheet ? `${sheet.rows.length} row${sheet.rows.length === 1 ? "" : "s"}, as uploaded.` : "As uploaded."}
      >
        {pdf && (
          <a className="btn secondary" href={`/documents/${id}?view=1`} target="_blank" rel="noreferrer">
            Open full screen
          </a>
        )}
        <a className="btn secondary" href={`/documents/${id}`}>
          Download
        </a>
      </PageHead>
      {pdf ? (
        <iframe className="file-view" src={`/documents/${id}?view=1`} title={doc.file_name} />
      ) : (
        <div className="card">
          {sheet?.rows.length ? (
            <Table>
              <thead>
                <tr>
                  {sheet.headers.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sheet.rows.slice(0, MAX_ROWS).map((r, i) => (
                  <tr key={i}>
                    {sheet.headers.map((h) => (
                      <td key={h}>{r[h]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>{problem ?? "This file has no rows."}</Empty>
          )}
          {sheet && sheet.rows.length > MAX_ROWS && (
            <p className="note">Showing the first {MAX_ROWS} rows. Download the file to see the rest.</p>
          )}
        </div>
      )}
    </>
  );
}
