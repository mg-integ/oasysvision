import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { CardHead, PageHead, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { loadDocument } from "@/lib/documents";
import { pct } from "@/lib/money";
import { matchItems, matchLine, parseInvoice, type InvoiceColumns, type ParsedInvoice } from "@/lib/invoice-parse";
import { receiveAndShip, uploadBrandInvoice } from "../../../flow-actions";
import { BillFields } from "@/components/bill-fields";
import { billStart } from "@/lib/bills";
import { ReceiveTable, type ReceiveLine } from "./receive-table";

export default async function ReceivePage({ params, searchParams }: PageProps<"/brand-pos/[id]/receive">) {
  const { id } = await params;
  const sp = await searchParams;
  const docId = typeof sp.doc === "string" ? sp.doc : null;
  const supabase = await createClient();
  const [{ data: bpo }, { data: rawLines }] = await Promise.all([
    supabase.from("v_brand_pos").select("*").eq("id", id).single(),
    supabase
      .from("v_brand_po_lines")
      .select("*")
      .eq("brand_po_id", id)
      .gt("qty_back_ordered", 0)
      .neq("line_status", "discontinued")
      .order("frame"),
  ]);
  if (!bpo) notFound();
  const [{ data: brand }, { data: cpo }] = await Promise.all([
    supabase.from("brands").select("invoice_columns, payment_terms").eq("id", bpo.brand_id).single(),
    supabase.from("customer_pos").select("customer:customers(import_columns)").eq("id", bpo.customer_po_id).single(),
  ]);
  const importCols = (cpo?.customer as { import_columns?: Record<string, string> } | null)?.import_columns ?? {};
  const expectedCol = importCols.expected_price ?? null;

  let invoice: ParsedInvoice | null = null;
  let parseError: string | null = null;
  let docName: string | null = null;
  if (docId) {
    const doc = await loadDocument(supabase, docId);
    if (doc) {
      docName = doc.file_name;
      try {
        invoice = await parseInvoice(doc.data, doc.file_name, (brand?.invoice_columns ?? {}) as InvoiceColumns);
      } catch (e) {
        parseError = e instanceof Error ? e.message : String(e);
      }
    }
  }

  const base = (rawLines ?? []).map((l) => ({
    l,
    m: matchLine(l.id, l.upc, l.brand_codes, l.source_row as Record<string, string> | null, importCols),
  }));
  const items = invoice?.items ?? [];
  const matches = matchItems(
    base.map((b) => b.m),
    items,
  );

  // Price checks for lines the invoice already filled in.
  const previewInput = base
    .filter((b) => matches[b.l.id] !== undefined && items[matches[b.l.id]].price)
    .map((b) => {
      const it = items[matches[b.l.id]];
      const perUnit = it.netAmount && it.quantity ? (Number(it.netAmount) / it.quantity).toFixed(2) : null;
      return { brand_po_line_id: b.l.id, list_cost: it.price, invoice_net: perUnit };
    });
  const flags = new Map<string, ReceiveLine["flags"]>();
  if (previewInput.length) {
    const { data } = await supabase.rpc("ov_preview_prices", { p_brand_po_id: id, p_lines: previewInput });
    for (const p of data ?? []) {
      flags.set(p.brand_po_line_id, {
        ourCost: p.our_cost,
        invoiceNet: p.invoice_net,
        costDiffers: p.cost_differs,
        beforeProfit: p.customer_before_profit,
        expectedDiffers: p.expected_differs,
        customerPrice: p.customer_price,
      });
    }
  }

  const lines: ReceiveLine[] = base.map(({ l, m }) => ({
    id: l.id,
    frame: l.frame,
    upc: l.upc,
    open: l.qty_back_ordered,
    tokens: [...m.tokens],
    expected: expectedCol ? ((l.source_row as Record<string, string> | null)?.[expectedCol] ?? null) : null,
    match: matches[l.id] ?? null,
    flags: flags.get(l.id) ?? null,
  }));

  const bill = billStart(invoice?.bill ?? null, brand?.payment_terms ?? null);

  const poNote =
    invoice?.poNumber &&
    ![bpo.our_po_number, bpo.store_po_number].some(
      (n) =>
        n &&
        invoice!
          .poNumber!.split(/[\s\-/,]+/)
          .concat(invoice!.poNumber!)
          .includes(n),
    )
      ? `The invoice names PO ${invoice.poNumber}, not ${bpo.our_po_number}${bpo.store_po_number ? ` or ${bpo.store_po_number}` : ""}. Check it is the right PO.`
      : null;

  return (
    <>
      <PageHead
        back={{ href: `/brand-pos/${id}`, label: `${bpo.brand} ${bpo.our_po_number}` }}
        title={`Receive ${bpo.our_po_number}`}
        sub={
          <>
            {bpo.brand} through {bpo.store} · for {bpo.customer} PO {bpo.customer_po_number}
          </>
        }
      />
      <Flash searchParams={searchParams} />

      <div className="card">
        <CardHead title="Brand invoice" />
        {docName ? (
          <p>
            <a href={`/files/${docId}`} target="_blank" rel="noreferrer">
              {docName}
            </a>
            {invoice && ` · ${items.length} lines read, ${Object.keys(matches).length} matched to this PO`}
          </p>
        ) : (
          <p className="note">Upload the brand&apos;s invoice (PDF, Excel or CSV) to fill in prices, or enter them by hand below.</p>
        )}
        {parseError && <p className="warn">The file could not be read: {parseError}. Enter the prices by hand.</p>}
        {poNote && <p className="warn">{poNote}</p>}
        <form action={uploadBrandInvoice} className="row">
          <input type="hidden" name="brand_po_id" value={id} />
          <label className="wide">
            {docName ? "Use a different file" : "Invoice file"}
            <input type="file" name="file" accept=".pdf,.xlsx,.csv" required />
          </label>
          <div>
            <SubmitButton className="secondary">Upload</SubmitButton>
          </div>
        </form>
      </div>

      {lines.length === 0 && <p className="note">Nothing left to receive on this PO. Anything else that arrived goes to Triage.</p>}
        <form action={receiveAndShip}>
          <input type="hidden" name="brand_po_id" value={id} />
          {docId && docName && <input type="hidden" name="document_id" value={docId} />}
          <div className="card row">
            <label>
              Brand invoice number{docName && " (optional)"}
              <input name="brand_invoice_number" defaultValue={invoice?.invoiceNumber ?? ""} required={!docName} />
            </label>
            <label>
              Received and shipped on
              <input type="date" name="received_on" defaultValue={todayISO()} required />
            </label>
            <label>
              Carrier
              <input name="carrier" />
            </label>
            <label>
              Tracking number
              <input name="tracking_number" />
            </label>
            <label>
              Notes
              <input name="notes" />
            </label>
          </div>
          <div className="card">
            <CardHead
              title="Payment terms"
              note={`What is owed on this invoice and when. It goes on Upcoming bills. ${bill.note}`}
            />
            <BillFields key={docId ?? "none"} start={bill} />
          </div>
          <ReceiveTable lines={lines} items={items} />
          <p className="note">
            Our cost is the brand invoice&apos;s net amount when it is filled in; otherwise the price less this PO&apos;s brand discount of{" "}
            {pct(bpo.brand_discount_pct)}.
          </p>
        </form>
    </>
  );
}
