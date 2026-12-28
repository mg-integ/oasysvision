import Link from "next/link";
import { Flash } from "@/components/flash";
import { Empty, PageHead, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";

export const metadata = { title: "Shipments" };

export default async function ReceivingsPage({ searchParams }: PageProps<"/receivings">) {
  const sp = await searchParams;
  const show = typeof sp.show === "string" ? sp.show : "todo";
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
          <Table>
            <thead>
              <tr>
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
        ) : (
          <Empty>{show === "todo" ? "Every shipment is invoiced." : "No shipments yet."}</Empty>
        )}
      </div>
    </>
  );
}
