import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { closeBackOrder, receive, updateBrandPoDetails, updateBrandPoLine } from "../../order-actions";

type Rule = { name: string; type: string; discount_pct: string };

export default async function BrandPoPage({ params, searchParams }: PageProps<"/brand-pos/[id]">) {
  const { id } = await params;
  const here = `/brand-pos/${id}`;
  const supabase = await createClient();
  const [{ data: bpo }, { data: lines }, { data: receivings }, { data: closures }] = await Promise.all([
    supabase.from("v_brand_pos").select("*").eq("id", id).single(),
    supabase.from("v_brand_po_lines").select("*").eq("brand_po_id", id).order("frame"),
    supabase.from("v_receivings").select("*").eq("brand_po_id", id).order("received_on"),
    supabase
      .from("back_order_closures")
      .select("id, quantity, reason, note, closed_on, brand_po_lines!inner(brand_po_id, frame_id)")
      .eq("brand_po_lines.brand_po_id", id),
  ]);
  if (!bpo) notFound();
  const openLines = (lines ?? []).filter((l) => l.qty_back_ordered > 0);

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

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Lines</h2>
        <table>
          <thead>
            <tr>
              <th>Frame</th>
              <th className="num">Ordered</th>
              <th className="num">Received</th>
              <th className="num">Closed</th>
              <th className="num">Back order</th>
              <th className="num">List cost</th>
              <th>Discount</th>
              <th className="num">Store cost each</th>
              <th className="num">Line cost</th>
            </tr>
          </thead>
          <tbody>
            {lines?.map((l) => (
              <tr key={l.id}>
                <td>
                  {l.frame}
                  <div className="note">{l.upc}</div>
                </td>
                <td className="num">{l.qty_ordered}</td>
                <td className="num">{l.qty_received}</td>
                <td className="num">{l.qty_closed}</td>
                <td className="num">{l.qty_back_ordered}</td>
                <td className="num">{money(l.list_cost)}</td>
                <td>
                  {l.discount_overridden ? (
                    <>
                      <span className="badge warn">Overridden {pct(l.override_discount_pct)}</span>
                      <div className="note">{l.override_note}</div>
                    </>
                  ) : (l.rule_discounts as Rule[]).length ? (
                    (l.rule_discounts as Rule[]).map((r, i) => (
                      <div key={i} className="note">
                        {i + 1}. {r.name}: {pct(r.discount_pct)}
                      </div>
                    ))
                  ) : (
                    <span className="note">No rule</span>
                  )}
                  {!l.discount_overridden && (l.rule_discounts as Rule[]).length > 1 && (
                    <div className="note">Combined {pct(l.effective_discount_pct)}</div>
                  )}
                </td>
                <td className="num">{money(l.net_unit_cost, 4)}</td>
                <td className="num">{money(l.line_cost)}</td>
              </tr>
            ))}
            <tr className="total">
              <td colSpan={8}>Store cost for the whole PO</td>
              <td className="num">{money(bpo.store_cost)}</td>
            </tr>
          </tbody>
        </table>
        {lines?.some((l) => l.qty_received === 0) && (
          <details>
            <summary>Correct a list cost or discount (only before anything is received on the line)</summary>
            {lines
              .filter((l) => l.qty_received === 0)
              .map((l) => (
                <form key={l.id} action={updateBrandPoLine} className="row" style={{ marginBottom: 8 }}>
                  <input type="hidden" name="brand_po_id" value={id} />
                  <input type="hidden" name="line_id" value={l.id} />
                  <div style={{ flex: "1 1 200px", alignSelf: "center" }}>{l.frame}</div>
                  <label>
                    List cost $
                    <input name="list_cost" defaultValue={l.list_cost} className="amt" required />
                  </label>
                  <label>
                    Override %
                    <input name="override_discount_pct" defaultValue={l.override_discount_pct ?? ""} className="amt" />
                  </label>
                  <label>
                    Override note
                    <input name="override_note" defaultValue={l.override_note ?? ""} />
                  </label>
                  <div>
                    <button className="small">Save</button>
                  </div>
                </form>
              ))}
          </details>
        )}
      </div>

      {openLines.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Record a pickup</h2>
          <p className="note">
            Select the items picked up from the store and enter the quantities. Each pickup is recorded with the brand&apos;s invoice
            number and gets its own customer invoice. Brand shipping and tax are recorded for reference; the store absorbs them.
          </p>
          <form action={receive} className="form">
            <input type="hidden" name="brand_po_id" value={id} />
            <div className="row">
              <label>
                Pickup date
                <input type="date" name="received_on" defaultValue={todayISO()} required />
              </label>
              <label>
                Brand invoice number
                <input name="brand_invoice_number" required />
              </label>
              <label>
                Brand invoice shipping $
                <input name="brand_invoice_shipping" className="amt" inputMode="decimal" />
              </label>
              <label>
                Brand invoice tax $
                <input name="brand_invoice_tax" className="amt" inputMode="decimal" />
              </label>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Frame</th>
                  <th className="num">Open</th>
                  <th>Picked up now</th>
                </tr>
              </thead>
              <tbody>
                {openLines.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <input type="hidden" name="line" value={l.id} />
                      {l.frame}
                    </td>
                    <td className="num">{l.qty_back_ordered}</td>
                    <td>
                      <input className="qty" type="number" min={0} max={l.qty_back_ordered} name={`qty_${l.id}`} defaultValue={0} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <label>
              Notes
              <input name="notes" />
            </label>
            <div>
              <button>Record pickup</button>
            </div>
          </form>
        </div>
      )}

      <div className="grid2">
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Pickups</h2>
          {receivings?.length ? (
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Brand invoice</th>
                  <th className="num">Frames</th>
                  <th>Shipped</th>
                  <th>Invoice</th>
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
                    <td>{r.shipped_on ? date(r.shipped_on) : <span className="badge warn">Not yet</span>}</td>
                    <td>
                      {r.invoice_id ? <Link href={`/invoices/${r.invoice_id}`}>{r.invoice_number}</Link> : <span className="badge warn">Not yet</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>Nothing picked up yet.</Empty>
          )}
        </div>
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Cancel or close short</h2>
          {closures?.length ? (
            <ul>
              {closures.map((c) => (
                <li key={c.id}>
                  {date(c.closed_on)}: {c.quantity} {c.reason === "cancelled" ? "cancelled" : "closed short"}. {c.note}
                </li>
              ))}
            </ul>
          ) : null}
          {openLines.length ? (
            <form action={closeBackOrder} className="form">
              <input type="hidden" name="back" value={here} />
              <div className="row">
                <label>
                  Line
                  <select name="brand_po_line_id">
                    {openLines.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.frame} ({l.qty_back_ordered} open)
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ flex: "0 0 90px" }}>
                  Qty
                  <input name="quantity" type="number" min={1} required />
                </label>
                <label>
                  Reason
                  <select name="reason">
                    <option value="closed_short">Closed short</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </label>
              </div>
              <label>
                Note (required)
                <input name="note" required />
              </label>
              <div>
                <button className="secondary">Close quantity</button>
              </div>
            </form>
          ) : (
            <Empty>Nothing open on this PO.</Empty>
          )}
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>PO details</h2>
        <form action={updateBrandPoDetails} className="row">
          <input type="hidden" name="id" value={id} />
          <label>
            Store&apos;s PO number with the brand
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
      </div>
    </>
  );
}
