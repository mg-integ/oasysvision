import Link from "next/link";
import { Bulk, BulkAction, BulkBar, BulkDelete, Tick, TickAll } from "@/components/bulk";
import { Flash } from "@/components/flash";
import { Empty, PageHead, Table, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { createInvoices, shipReceivings } from "../bulk-actions";

export const metadata = { title: "Shipments" };

export default async function ReceivingsPage({ searchParams }: PageProps<"/receivings">) {
  const sp = await searchParams;
  const show = typeof sp.show === "string" ? sp.show : "todo";
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  let q = supabase.from("v_receivings").select("*").order("received_on", { ascending: false }).limit(300);
  if (show === "todo") q = q.is("invoice_id", null);
  const { data } = await q;
  return (
    <>
      <PageHead title="Shipments" sub="Frames received against a brand invoice and shipped. Each shipment is invoiced on its own." />
      <Flash searchParams={searchParams} />
      <div className="tabs">
        <Link href="/receivings" className={show === "todo" ? "on" : ""}>
          To ship or invoice
        </Link>
        <Link href="/receivings?show=all" className={show === "all" ? "on" : ""}>
          All
        </Link>
      </div>
      <div className="card">
        {data?.length ? (
          <Bulk
            noun={["shipment", "shipments"]}
            items={data.map((r) => ({ id: r.id, name: `Shipment of ${date(r.received_on)}${r.brand_invoice_number ? `, brand invoice ${r.brand_invoice_number}` : ""}` }))}
          >
            <BulkBar>
              <BulkAction
                label="Mark shipped"
                action={shipReceivings}
                targets={Object.fromEntries(data.filter((r) => !r.shipment_id).map((r) => [r.id, [r.id]]))}
                skipped="already shipped"
              >
                <div className="row">
                  <label>
                    Ship date
                    <input type="date" name="shipped_on" defaultValue={todayISO()} required />
                  </label>
                  <label>
                    Carrier
                    <input name="carrier" />
                  </label>
                  <label>
                    Tracking number
                    <input name="tracking_number" />
                  </label>
                </div>
              </BulkAction>
              <BulkAction
                label="Create invoices"
                action={createInvoices}
                targets={Object.fromEntries(data.filter((r) => r.shipment_id && !r.invoice_id).map((r) => [r.id, [r.id]]))}
                skipped="already invoiced, or not shipped yet"
              >
                <p>Each shipment gets its own invoice, priced as usual, with no shipping charge. To bill shipping, invoice it from its own page.</p>
                <label>
                  Invoice date
                  <input type="date" name="invoice_date" defaultValue={todayISO()} required />
                </label>
              </BulkAction>
              {canDelete && <BulkDelete kind="shipment" />}
            </BulkBar>
            <Table>
              <thead>
                <tr>
                  <th className="tick">
                    <TickAll />
                  </th>
                  <th>Received</th>
                  <th>Customer PO</th>
                  <th>Brand PO</th>
                  <th>Store</th>
                  <th className="num">Frames</th>
                  <th>Shipped</th>
                  <th>Invoice</th>
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.id}>
                    <td className="tick">
                      <Tick id={r.id} />
                    </td>
                    <td>
                      <Link href={`/receivings/${r.id}`}>{date(r.received_on)}</Link>
                      <div className="note">{r.brand_invoice_number ? `Brand inv. ${r.brand_invoice_number}` : "No brand invoice number"}</div>
                    </td>
                    <td>
                      <Link href={`/orders/${r.customer_po_id}`}>{r.customer_po_number}</Link>
                      <div className="note">{r.customer}</div>
                    </td>
                    <td>
                      <Link href={`/brand-pos/${r.brand_po_id}`}>{r.our_po_number}</Link>
                    </td>
                    <td>
                      {r.store}
                      <div className="note">{r.brand}</div>
                    </td>
                    <td className="num">{r.quantity}</td>
                    <td>{r.shipped_on ? date(r.shipped_on) : <span className="badge warn">Not yet</span>}</td>
                    <td>
                      {r.invoice_id ? (
                        <Link href={`/invoices/${r.invoice_id}`}>{r.invoice_number}</Link>
                      ) : (
                        <span className="badge warn">Not yet</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Bulk>
        ) : (
          <Empty>{show === "todo" ? "Every shipment is invoiced." : "No shipments yet."}</Empty>
        )}
      </div>
    </>
  );
}
