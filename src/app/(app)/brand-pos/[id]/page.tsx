import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { Icon } from "@/components/icons";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, Empty, PageHead, todayISO, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { pieces, type PoCap } from "@/lib/caps";
import { capPeriod } from "@/lib/caps-data";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { lineTotals, totalText } from "@/lib/po-totals";
import { allowOverCap } from "../../cap-actions";
import { saveBrandPoPricing, submitBrandPo, updateStorePoNumber } from "../../flow-actions";
import { LinesForm } from "./lines-form";

type Received = {
  id: string;
  documents: { id: string; file_name: string } | null;
  receiving_lines: { id: string; brand_po_line_id: string; quantity: number }[];
};

export default async function BrandPoPage({ params, searchParams }: PageProps<"/brand-pos/[id]">) {
  const { id } = await params;
  const { on } = await searchParams;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  // The day this PO would be ordered: today, or the date a submit was just refused for.
  const day = typeof on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : todayISO();
  const [{ data: bpo }, { data: lines }, { data: receivings }, { data: receivedRaw }, { data: caps }, { name: periodName }] = await Promise.all([
    supabase.from("v_brand_pos").select("*").eq("id", id).single(),
    supabase.from("v_brand_po_lines").select("*").eq("brand_po_id", id).order("frame"),
    supabase.from("v_receivings").select("*").eq("brand_po_id", id).order("received_on"),
    supabase
      .from("receivings")
      .select("id, documents(id, file_name), receiving_lines(id, brand_po_line_id, quantity)")
      .eq("brand_po_id", id),
    supabase.rpc("ov_brand_po_caps", { p_ids: [id], p_on: day }),
    capPeriod(supabase, day),
  ]);
  if (!bpo) notFound();
  const newFlow = bpo.brand_discount_pct !== null;
  const invoiced = (receivings ?? []).some((r) => r.invoice_id);
  const open = (lines ?? []).some((l) => l.qty_back_ordered > 0);

  const received = new Map(((receivedRaw ?? []) as unknown as Received[]).map((r) => [r.id, r]));
  // Everything that arrived, per PO line, for moving it back to not received.
  const arrivals = (receivings ?? []).flatMap((r) =>
    (received.get(r.id)?.receiving_lines ?? []).map((l) => ({
      ...l,
      invoice: r.invoice_id ? { id: r.invoice_id as string, number: r.invoice_number as string } : null,
    })),
  );
  const cap = ((caps ?? []) as PoCap[])[0];
  const held = cap?.over_by > 0 && !cap.override_note;

  const totals = lineTotals(lines ?? []);

  const sent = bpo.submitted_on !== null || bpo.status !== "new";
  const confirmed = bpo.confirmed_on !== null;
  const pending = (lines ?? []).filter((l) => l.line_status === "pending" && l.qty_back_ordered > 0).length;
  const shippedAll = bpo.status === "shipped" || bpo.status === "closed";
  const toInvoice = (receivings ?? []).filter((r) => !r.invoice_id);
  const invoicedAll = shippedAll && toInvoice.length === 0;
  const step = (n: number, done: boolean, title: string) => (
    <h3>
      <span className="mark">{done ? <Icon name="check" /> : n}</span>
      {title}
      {done && <span className="sr-only">, done</span>}
    </h3>
  );
  const cls = (done: boolean, now: boolean) => `step ${done ? "done" : now ? "now" : ""}`;

  return (
    <>
      <PageHead
        back={{ href: "/brand-pos", label: "Brand POs" }}
        title={`${bpo.brand} ${bpo.our_po_number}`}
        status={<Badge value={bpo.status} />}
        sub={
          <>
            Through {bpo.store} (account {bpo.account_number}) · dated {date(bpo.po_date)} · for{" "}
            <Link href={`/orders/${bpo.customer_po_id}`}>
              {bpo.customer} PO {bpo.customer_po_number}
            </Link>
          </>
        }
      >
        {canDelete && (
          <DeleteButton kind="brand_po" id={id} name={`Brand PO ${bpo.our_po_number}`} after={`/orders/${bpo.customer_po_id}`} />
        )}
      </PageHead>
      <Flash searchParams={searchParams} />

      {newFlow && (
        <div className="card steps">
          <div className={cls(sent, !sent)}>
            {step(1, sent, "Send to the brand")}
            <p className="note">
              {bpo.submitted_on
                ? `Submitted ${date(bpo.submitted_on)}. `
                : held
                  ? "Held because of the ordering cap. "
                  : "Download the file, send it, then mark it submitted. "}
              Columns follow <Link href={`/stores/${bpo.store_id}`}>{bpo.store}&apos;s rules</Link>.
            </p>
            {cap && !bpo.submitted_on && (
              <p className={cap.over_by > 0 ? "warn" : "note"}>
                {cap.over_by > 0 && <strong>Over the cap by {pieces(cap.over_by)}. </strong>}
                {cap.ordered} already ordered in {periodName} plus {cap.pieces} on this PO, of a cap of {cap.order_cap}.
              </p>
            )}
            {cap?.override_note && <p className="note">Allowed over the cap: {cap.override_note}</p>}
            {held && (
              <form action={allowOverCap} className="btns">
                <input type="hidden" name="brand_po_id" value={id} />
                <input name="note" placeholder="Why it may go over" aria-label="Why it may go over the cap" required />
                <SubmitButton>Allow over the cap</SubmitButton>
              </form>
            )}
            {!held && (
              <form action={submitBrandPo} className="btns">
                <a className="btn secondary" href={`/brand-pos/${id}/file`}>
                  <Icon name="download" />
                  {bpo.file_name}
                </a>
                {!bpo.submitted_on && (
                  <>
                    <input type="hidden" name="brand_po_id" value={id} />
                    <input type="date" name="submitted_on" defaultValue={day} aria-label="Sent on" />
                    <SubmitButton className={sent ? "secondary" : undefined}>Mark submitted</SubmitButton>
                  </>
                )}
              </form>
            )}
          </div>
          <div className={cls(confirmed || shippedAll, sent && !confirmed && !shippedAll)}>
            {step(2, confirmed || shippedAll, "Brand confirms")}
            <p className="note">
              {confirmed
                ? `Confirmed ${date(bpo.confirmed_on)}.`
                : shippedAll
                  ? "Everything has shipped."
                  : pending
                    ? "Mark backordered and discontinued items below. The rest become in stock."
                    : "Every item below already has its status."}
            </p>
            {!confirmed && !shippedAll && !held && (
              // Part of the frames form below, so statuses picked there but not saved yet are saved first.
              <div className="btns">
                <input form="po-lines" type="date" name="confirmed_on" defaultValue={todayISO()} aria-label="Confirmed on" />
                <button form="po-lines" type="submit" name="confirm" value="1" className={sent ? undefined : "secondary"}>
                  Mark confirmed
                </button>
              </div>
            )}
          </div>
          <div className={cls(shippedAll, (confirmed || bpo.status === "partially_shipped") && !shippedAll)}>
            {step(3, shippedAll, "Receive the brand invoice")}
            <p className="note">
              {bpo.qty_received} of {totals.total} frames shipped
              {open ? `, ${bpo.qty_back_ordered} still open.` : ". Nothing left to receive."}
            </p>
            <div className="meter" aria-hidden="true">
              <i style={{ width: `${totals.total ? (bpo.qty_received / totals.total) * 100 : 0}%` }} />
            </div>
            {open && (
              <div className="btns">
                <Link className={confirmed || bpo.status === "partially_shipped" ? "btn" : "btn secondary"} href={`/brand-pos/${id}/receive`}>
                  Receive items
                </Link>
              </div>
            )}
          </div>
          <div className={cls(invoicedAll, toInvoice.length > 0)}>
            {step(4, invoicedAll, "Invoice the customer")}
            <p className="note">
              {toInvoice.length
                ? `${toInvoice.length} shipment${toInvoice.length === 1 ? "" : "s"} ready to invoice.`
                : receivings?.length
                  ? "Every shipment so far is invoiced."
                  : "Each shipment gets its own invoice, on 30-day terms."}
            </p>
            {toInvoice.length > 0 && (
              <div className="btns">
                <Link className="btn secondary" href={`/receivings/${toInvoice[0].id}`}>
                  Create invoice
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="split">
        <div>
          <LinesForm
            brandPoId={id}
            canUndo={canDelete}
            total={totalText(totals)}
            lines={(lines ?? []).map((l) => {
              const settable = l.qty_back_ordered > 0 && l.line_status !== "discontinued";
              return {
                id: l.id,
                frame: l.frame,
                upc: l.upc,
                ordered: l.qty_ordered,
                shipped: l.qty_received,
                open: l.qty_back_ordered,
                status: settable ? l.line_status : l.shown_status,
                note: l.status_note,
                received: arrivals
                  .filter((a) => a.brand_po_line_id === l.id)
                  .map((a) => ({ id: a.id, frame: l.frame, quantity: a.quantity, invoice: a.invoice })),
                settable,
              };
            })}
          />

          <div className="card">
            <CardHead title="Shipments" />
            {receivings?.length ? (
              <Table>
                <thead>
                  <tr>
                    <th>Received and shipped</th>
                    <th>Brand invoice</th>
                    <th className="num">Items</th>
                    <th>Customer invoice</th>
                  </tr>
                </thead>
                <tbody>
                  {receivings.map((r) => {
                    const doc = received.get(r.id)?.documents;
                    return (
                      <tr key={r.id}>
                        <td>
                          <Link href={`/receivings/${r.id}`}>{date(r.received_on)}</Link>
                        </td>
                        <td>
                          {r.brand_invoice_number}
                          {doc && (
                            <div className={r.brand_invoice_number ? "note" : undefined}>
                              <Link href={`/files/${doc.id}`}>{doc.file_name}</Link>
                            </div>
                          )}
                        </td>
                        <td className="num">{r.quantity}</td>
                        <td>
                          {r.invoice_id ? (
                            <Link href={`/invoices/${r.invoice_id}`}>{r.invoice_number}</Link>
                          ) : (
                            <Link href={`/receivings/${r.id}`}>Create invoice</Link>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            ) : (
              <Empty>Nothing received yet.</Empty>
            )}
          </div>
        </div>

        <div>
          {newFlow && (
            <div className="card">
              <CardHead title="Pricing for this PO" />
              <form action={saveBrandPoPricing} className="form">
                <input type="hidden" name="brand_po_id" value={id} />
                <div className="row">
                  <label>
                    Discount we get %
                    <input
                      name="brand_discount_pct"
                      className="amt"
                      defaultValue={pct(bpo.brand_discount_pct).replace("%", "")}
                      disabled={invoiced}
                    />
                  </label>
                  <label>
                    Discount customer gets %
                    <input
                      name="customer_discount_pct"
                      className="amt"
                      defaultValue={pct(bpo.customer_discount_pct).replace("%", "")}
                      disabled={invoiced}
                    />
                  </label>
                </div>
                <div className="row">
                  <label>
                    Our profit
                    <select name="profit_type" defaultValue={bpo.profit_type ?? "pct"} disabled={invoiced}>
                      <option value="pct">% of the customer&apos;s price</option>
                      <option value="per_frame">$ per frame</option>
                    </select>
                  </label>
                  <label>
                    Amount
                    <input
                      name="profit_value"
                      className="amt"
                      defaultValue={bpo.profit_type === "per_frame" ? bpo.profit_value : pct(bpo.profit_value).replace("%", "")}
                      disabled={invoiced}
                    />
                  </label>
                </div>
                {invoiced ? (
                  <p className="note">Locked: part of this PO is invoiced.</p>
                ) : (
                  <div>
                    <p className="note">
                      A discount changed here is also saved as {bpo.store}&apos;s {bpo.brand} discount for new POs. Other POs keep theirs.
                    </p>
                    <SubmitButton className="secondary">Save pricing</SubmitButton>
                  </div>
                )}
              </form>
            </div>
          )}
          <div className="card">
            <CardHead title="Details" />
            <form action={updateStorePoNumber} className="form">
              <input type="hidden" name="id" value={id} />
              <label>
                Store&apos;s own PO number
                <input name="store_po_number" defaultValue={bpo.store_po_number ?? ""} />
              </label>
              <label>
                Notes
                <input name="notes" defaultValue={bpo.notes ?? ""} />
              </label>
              <div>
                <SubmitButton className="secondary">Save</SubmitButton>
              </div>
            </form>
            {!newFlow && (
              <p className="note">This PO was entered before uploads, with typed list costs: {money(bpo.store_cost)} store cost.</p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
