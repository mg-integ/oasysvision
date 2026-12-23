import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date, lineLabel } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { saveBrandPoPricing, saveLineStatuses, submitBrandPo, updateStorePoNumber } from "../../flow-actions";

const STATUSES = ["pending", "in_stock", "backordered", "discontinued"] as const;

export default async function BrandPoPage({ params, searchParams }: PageProps<"/brand-pos/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: bpo }, { data: lines }, { data: receivings }] = await Promise.all([
    supabase.from("v_brand_pos").select("*").eq("id", id).single(),
    supabase.from("v_brand_po_lines").select("*").eq("brand_po_id", id).order("frame"),
    supabase.from("v_receivings").select("*").eq("brand_po_id", id).order("received_on"),
  ]);
  if (!bpo) notFound();
  const newFlow = bpo.brand_discount_pct !== null;
  const invoiced = (receivings ?? []).some((r) => r.invoice_id);
  const open = (lines ?? []).some((l) => l.qty_back_ordered > 0);

  return (
    <>
      <PageHead
        title={`Brand PO ${bpo.our_po_number}`}
        sub={
          <>
            {bpo.brand} through {bpo.store} (account {bpo.account_number}) · dated {date(bpo.po_date)} · for{" "}
            <Link href={`/orders/${bpo.customer_po_id}`}>
              {bpo.customer} PO {bpo.customer_po_number}
            </Link>
          </>
        }
      >
        <Badge value={bpo.status} />
      </PageHead>
      <Flash searchParams={searchParams} />

      {newFlow && (
        <div className="steps">
          <div className={`card step ${bpo.submitted_on ? "done" : ""}`}>
            <h3>1. Send to the brand</h3>
            <p>
              <a className="btn secondary" href={`/brand-pos/${id}/file`}>
                Download {bpo.file_name}
              </a>
            </p>
            {bpo.submitted_on ? (
              <p className="note">Submitted {date(bpo.submitted_on)}.</p>
            ) : (
              <form action={submitBrandPo} className="row">
                <input type="hidden" name="brand_po_id" value={id} />
                <label>
                  Sent on
                  <input type="date" name="submitted_on" defaultValue={todayISO()} />
                </label>
                <div>
                  <button>Mark submitted</button>
                </div>
              </form>
            )}
            <p className="note">
              Columns follow {bpo.store}&apos;s rules for {bpo.brand} (<Link href={`/stores/${bpo.store_id}`}>change</Link>).
            </p>
          </div>
          <div className={`card step ${bpo.status === "shipped" || bpo.status === "closed" ? "done" : ""}`}>
            <h3>2. Receive the brand invoice</h3>
            <p className="note">Upload the invoice, then scan or check off what arrived. Those items are marked shipped.</p>
            {open ? (
              <Link className="btn" href={`/brand-pos/${id}/receive`}>
                Receive items
              </Link>
            ) : (
              <p className="note">Nothing left to receive.</p>
            )}
          </div>
          <div className="card step">
            <h3>Pricing for this PO</h3>
            <form action={saveBrandPoPricing} className="form">
              <input type="hidden" name="brand_po_id" value={id} />
              <div className="row">
                <label>
                  Discount we get %
                  <input name="brand_discount_pct" className="amt" defaultValue={pct(bpo.brand_discount_pct).replace("%", "")} disabled={invoiced} />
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
              {invoiced ? <p className="note">Locked: part of this PO is invoiced.</p> : <div><button className="secondary small">Save pricing</button></div>}
            </form>
          </div>
        </div>
      )}

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Lines</h2>
        <form action={saveLineStatuses}>
          <input type="hidden" name="brand_po_id" value={id} />
          <table>
            <thead>
              <tr>
                <th>Frame</th>
                <th>UPC</th>
                <th className="num">Ordered</th>
                <th className="num">Shipped</th>
                <th className="num">Open</th>
                <th>Status</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {lines?.map((l) => {
                const settable = l.qty_back_ordered > 0 && l.line_status !== "discontinued";
                return (
                  <tr key={l.id}>
                    <td>{l.frame}</td>
                    <td>{l.upc}</td>
                    <td className="num">{l.qty_ordered}</td>
                    <td className="num">{l.qty_received}</td>
                    <td className="num">{l.qty_back_ordered}</td>
                    <td>
                      {settable ? (
                        <>
                          <input type="hidden" name="line" value={l.id} />
                          <select name={`status_${l.id}`} defaultValue={l.line_status} aria-label="Status">
                            {STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {lineLabel(s)}
                              </option>
                            ))}
                          </select>
                        </>
                      ) : (
                        <Badge value={l.shown_status} text={lineLabel(l.shown_status)} />
                      )}
                    </td>
                    <td>{settable ? <input name={`note_${l.id}`} defaultValue={l.status_note ?? ""} aria-label="Note" /> : l.status_note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {(lines ?? []).some((l) => l.qty_back_ordered > 0 && l.line_status !== "discontinued") && (
            <div className="row" style={{ marginTop: 12 }}>
              <button>Save statuses</button>
              <button className="secondary" name="set_all" value="in_stock">
                Mark all in stock
              </button>
              <span className="note">Discontinued closes the line for good; the customer isn&apos;t billed for it.</span>
            </div>
          )}
        </form>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Shipments</h2>
        {receivings?.length ? (
          <table>
            <thead>
              <tr>
                <th>Received and shipped</th>
                <th>Brand invoice</th>
                <th className="num">Items</th>
                <th>Customer invoice</th>
              </tr>
            </thead>
            <tbody>
              {receivings.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/receivings/${r.id}`}>{date(r.received_on)}</Link>
                  </td>
                  <td>{r.brand_invoice_number}</td>
                  <td className="num">{r.quantity}</td>
                  <td>{r.invoice_id ? <Link href={`/invoices/${r.invoice_id}`}>{r.invoice_number}</Link> : <Link href={`/receivings/${r.id}`}>Create invoice</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>Nothing received yet.</Empty>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Details</h2>
        <form action={updateStorePoNumber} className="row">
          <input type="hidden" name="id" value={id} />
          <label>
            Store&apos;s own PO number (if any)
            <input name="store_po_number" defaultValue={bpo.store_po_number ?? ""} />
          </label>
          <label>
            Notes
            <input name="notes" defaultValue={bpo.notes ?? ""} />
          </label>
          <div>
            <button className="secondary">Save</button>
          </div>
        </form>
        {!newFlow && <p className="note">This PO was entered before uploads, with typed list costs: {money(bpo.store_cost)} store cost.</p>}
      </div>
    </>
  );
}
