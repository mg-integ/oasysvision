import Link from "next/link";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, Empty, PageHead, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { codeKey } from "@/lib/codes";
import { loadDocument } from "@/lib/documents";
import { date } from "@/lib/format";
import { matchItems, matchLine, parseInvoice, type InvoiceColumns, type ParsedInvoice } from "@/lib/invoice-parse";
import { findOurPoNumber } from "@/lib/sheets";
import { uploadBrandInvoice } from "../flow-actions";

const OPEN = ["new", "submitted", "confirmed", "partially_shipped"];

/** The invoice's PO field names this PO number ("187000 - BUDGET" names 187000). */
function namesPo(onInvoice: string, ours: string | null): boolean {
  if (!ours) return false;
  const a = codeKey(onInvoice);
  const b = codeKey(ours);
  return b.length >= 3 && (a === b || onInvoice.split(/[\s\-/,]+/).some((w) => codeKey(w) === b));
}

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
      ? await supabase
          .from("v_brand_po_lines")
          .select("brand_po_id, upc, brand_codes, source_row")
          .in("brand_po_id", ids)
          .gt("qty_back_ordered", 0)
      : { data: [] };
    const items = invoice?.items ?? [];
    for (const p of pos ?? []) {
      let s = 0;
      if (ourPo && p.our_po_number === ourPo) s += 1000;
      if (invoice?.poNumber && (namesPo(invoice.poNumber, p.store_po_number) || namesPo(invoice.poNumber, p.our_po_number))) s += 1000;
      const poLines = (lines ?? [])
        .filter((l) => l.brand_po_id === p.id)
        .map((l, i) => matchLine(String(i), l.upc, l.brand_codes, l.source_row as Record<string, string> | null, null));
      s += Object.keys(matchItems(poLines, items)).length;
      if (s > 0) scores.set(p.id, s);
    }
  }
  const ranked = [...(pos ?? [])].sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0));
  const best = ranked.length && (scores.get(ranked[0].id) ?? 0) > 0 ? ranked[0].id : null;

  return (
    <>
      <PageHead
        back={{ href: "/brand-pos", label: "Brand POs" }}
        title="Receive a brand invoice"
        sub="Upload the brand's invoice, pick the open PO it is for, then check off what arrived."
      />
      <Flash searchParams={searchParams} />
      <div className="card">
        <form action={uploadBrandInvoice} className="row">
          <label className="wide">
            Brand invoice (PDF, Excel or CSV)
            <input type="file" name="file" accept=".pdf,.xlsx,.csv" required />
          </label>
          <div>
            <SubmitButton>Upload</SubmitButton>
          </div>
        </form>
        {docName && (
          <p>
            Uploaded <a href={`/files/${docId}`} target="_blank" rel="noreferrer">{docName}</a>
            {invoice &&
              ` · ${invoice.items.length} lines read${invoice.invoiceNumber ? ` · invoice ${invoice.invoiceNumber}` : ""}${invoice.poNumber ? ` · names PO ${invoice.poNumber}` : ""}`}
          </p>
        )}
        {parseError && <p className="warn">The file could not be read ({parseError}). Pick the PO and enter prices by hand.</p>}
      </div>

      <div className="card">
        <CardHead
          title={docId ? "Which open PO is it for?" : "Open brand POs"}
          note="Items on the invoice that aren't on the PO go to Triage while you receive it."
        >
          <Link className="btn secondary small" href={`/receive/no-po${docId ? `?doc=${docId}` : ""}`}>
            Not for any PO
          </Link>
        </CardHead>
        {ranked.length === 0 ? (
          <Empty>No open brand POs.</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>PO</th>
                <th>Brand</th>
                <th>Store</th>
                <th>Customer</th>
                <th>Dated</th>
                <th className="num">Open frames</th>
                <th>Status</th>
                {docId && <th>Match</th>}
                <th aria-label="Receive" />
              </tr>
            </thead>
            <tbody>
              {ranked.map((p) => {
                const s = scores.get(p.id) ?? 0;
                return (
                  <tr key={p.id}>
                    <td>
                      <Link href={`/brand-pos/${p.id}`}>{p.our_po_number}</Link>
                      {p.store_po_number && <div className="note">Store PO {p.store_po_number}</div>}
                    </td>
                    <td>{p.brand}</td>
                    <td>{p.store}</td>
                    <td>
                      {p.customer}
                      <div className="note">PO {p.customer_po_number}</div>
                    </td>
                    <td>{date(p.po_date)}</td>
                    <td className="num">{p.qty_back_ordered}</td>
                    <td>
                      <Badge value={p.status} />
                    </td>
                    {docId && (
                      <td>
                        {s > 0 && (
                          <Badge value="match" kind="ok" text={s >= 1000 ? "PO number matches" : `${s} line${s === 1 ? "" : "s"} match`} />
                        )}
                      </td>
                    )}
                    <td>
                      <Link
                        className={`btn small ${p.id === best ? "" : "secondary"}`}
                        href={`/brand-pos/${p.id}/receive${docId ? `?doc=${docId}` : ""}`}
                      >
                        Receive
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </div>
    </>
  );
}
