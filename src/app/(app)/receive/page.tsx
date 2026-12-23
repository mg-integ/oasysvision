import Link from "next/link";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { codeKey } from "@/lib/codes";
import { loadDocument } from "@/lib/documents";
import { date } from "@/lib/format";
import { lineTokens, parseInvoice, type InvoiceColumns, type ParsedInvoice } from "@/lib/invoice-parse";
import { findOurPoNumber } from "@/lib/sheets";
import { uploadBrandInvoice } from "../flow-actions";

const OPEN = ["new", "submitted", "partially_shipped"];

export default async function ReceivePage({ searchParams }: PageProps<"/receive">) {
  const sp = await searchParams;
  const docId = typeof sp.doc === "string" ? sp.doc : null;
  const supabase = await createClient();
  const { data: pos } = await supabase.from("v_brand_pos").select("*").in("status", OPEN).order("po_date", { ascending: false });

  let invoice: ParsedInvoice | null = null;
  let docName: string | null = null;
  let parseError: string | null = null;
  let ourPo: string | null = null;
  const scores = new Map<string, number>();
  if (docId) {
    const doc = await loadDocument(supabase, docId);
    if (doc) {
      docName = doc.file_name;
      ourPo = findOurPoNumber({ headers: [], rows: [] }, doc.file_name);
      try {
        // Brands keep their own invoice columns; without a brand yet, try the common names.
        invoice = await parseInvoice(doc.data, doc.file_name, {} as InvoiceColumns);
        ourPo = ourPo ?? /OV-PO-\d+/i.exec(invoice.text)?.[0]?.toUpperCase() ?? null;
      } catch (e) {
        parseError = e instanceof Error ? e.message : String(e);
      }
    }
    // Rank open POs: the PO number on the invoice first, then how many invoice lines share a code with the PO.
    const ids = (pos ?? []).map((p) => p.id);
    const { data: lines } = ids.length
      ? await supabase.from("v_brand_po_lines").select("brand_po_id, upc, brand_codes, source_row").in("brand_po_id", ids).gt("qty_back_ordered", 0)
      : { data: [] };
    const codes = (invoice?.items ?? []).flatMap((it) => it.codes.map(codeKey));
    for (const p of pos ?? []) {
      let s = 0;
      if (ourPo && p.our_po_number === ourPo) s += 1000;
      if (invoice?.poNumber && (p.store_po_number === invoice.poNumber || p.our_po_number === invoice.poNumber)) s += 1000;
      for (const l of (lines ?? []).filter((l) => l.brand_po_id === p.id)) {
        const t = lineTokens(l.upc, l.brand_codes, l.source_row as Record<string, string> | null);
        if (codes.some((c) => t.has(c))) s += 1;
      }
      if (s > 0) scores.set(p.id, s);
    }
  }
  const ranked = [...(pos ?? [])].sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0));
  const best = ranked.length && (scores.get(ranked[0].id) ?? 0) > 0 ? ranked[0].id : null;

  return (
    <>
      <PageHead title="Receive a brand invoice" sub="Upload the brand's invoice, pick the open PO it is for, then check off what arrived." />
      <Flash searchParams={searchParams} />
      <div className="card">
        <form action={uploadBrandInvoice} className="row">
          <label style={{ flex: 2 }}>
            Brand invoice (PDF, Excel or CSV)
            <input type="file" name="file" accept=".pdf,.xlsx,.csv" required />
          </label>
          <div>
            <button>Upload</button>
          </div>
        </form>
        {docName && (
          <p>
            Uploaded <a href={`/documents/${docId}`}>{docName}</a>
            {invoice && ` · ${invoice.items.length} lines read${invoice.invoiceNumber ? ` · invoice ${invoice.invoiceNumber}` : ""}${invoice.poNumber ? ` · names PO ${invoice.poNumber}` : ""}`}
          </p>
        )}
        {parseError && <p className="warn">The file could not be read ({parseError}). Pick the PO and enter prices by hand.</p>}
      </div>

      <h2>{docId ? "Which open PO is it for?" : "Open brand POs"}</h2>
      {ranked.length === 0 ? (
        <Empty>No open brand POs.</Empty>
      ) : (
        <table>
          <thead>
            <tr>
              <th>PO</th>
              <th>Brand</th>
              <th>Store</th>
              <th>Customer</th>
              <th>Dated</th>
              <th>Open frames</th>
              <th>Status</th>
              {docId && <th>Match</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {ranked.map((p) => {
              const s = scores.get(p.id) ?? 0;
              return (
                <tr key={p.id}>
                  <td>
                    <Link href={`/brand-pos/${p.id}`}>{p.our_po_number}</Link>
                    {p.store_po_number && <div className="note">store PO {p.store_po_number}</div>}
                  </td>
                  <td>{p.brand}</td>
                  <td>{p.store}</td>
                  <td>
                    {p.customer} {p.customer_po_number}
                  </td>
                  <td>{date(p.po_date)}</td>
                  <td className="num">{p.qty_back_ordered}</td>
                  <td>
                    <Badge value={p.status} />
                  </td>
                  {docId && <td>{s >= 1000 ? "PO number matches" : s > 0 ? `${s} lines match` : ""}</td>}
                  <td>
                    <Link className={`btn ${p.id === best ? "" : "secondary"}`} href={`/brand-pos/${p.id}/receive${docId ? `?doc=${docId}` : ""}`}>
                      Receive
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
