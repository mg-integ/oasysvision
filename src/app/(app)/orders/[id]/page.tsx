import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money, pct } from "@/lib/money";

export default async function OrderPage({ params, searchParams }: PageProps<"/orders/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: po }, { data: brandPos }, { data: invoices }] = await Promise.all([
    supabase.from("customer_pos").select("*, customers(company_name), stores(name), documents(id, file_name)").eq("id", id).single(),
    supabase.from("v_brand_pos").select("*").eq("customer_po_id", id).order("our_po_number"),
    supabase.from("v_invoices").select("*").eq("customer_po_id", id).order("invoice_number"),
  ]);
  if (!po) notFound();
  const customer = (po.customers as unknown as { company_name: string } | null)?.company_name;
  const store = (po.stores as unknown as { name: string } | null)?.name;
  const doc = po.documents as unknown as { id: string; file_name: string } | null;

  return (
    <>
      <PageHead
        title={`Customer PO ${po.po_number}`}
        sub={
          <>
            {customer} · dated {date(po.po_date)} · ship to {po.ship_to_state}
            {store && <> · through {store}</>}
            {doc && (
              <>
                {" "}
                · <a href={`/documents/${doc.id}`}>{doc.file_name}</a>
              </>
            )}
          </>
        }
      />
      <Flash searchParams={searchParams} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Brand POs</h2>
        <p className="note">One per brand. Download the file, send it to the brand, then mark it submitted.</p>
        {brandPos?.length ? (
          <table>
            <thead>
              <tr>
                <th>Our PO</th>
                <th>Brand</th>
                <th>Status</th>
                <th className="num">Frames</th>
                <th className="num">Shipped</th>
                <th className="num">Still open</th>
                <th>Pricing</th>
                <th>File</th>
              </tr>
            </thead>
            <tbody>
              {brandPos.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link href={`/brand-pos/${b.id}`}>{b.our_po_number}</Link>
                  </td>
                  <td>{b.brand}</td>
                  <td>
                    <Badge value={b.status} />
                  </td>
                  <td className="num">{b.qty_ordered}</td>
                  <td className="num">{b.qty_received}</td>
                  <td className="num">{b.qty_back_ordered}</td>
                  <td className="note">
                    {b.brand_discount_pct !== null ? (
                      <>
                        we get {pct(b.brand_discount_pct)} · customer gets {pct(b.customer_discount_pct)} · profit{" "}
                        {b.profit_type === "per_frame" ? `${money(b.profit_value)}/frame` : pct(b.profit_value)}
                      </>
                    ) : (
                      "typed list costs"
                    )}
                  </td>
                  <td>{b.file_name && <a href={`/brand-pos/${b.id}/file`}>{b.file_name}</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No brand POs.</Empty>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Invoices</h2>
        {invoices?.length ? (
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Date</th>
                <th>Due</th>
                <th>Status</th>
                <th className="num">Total</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td>
                    <Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link>
                  </td>
                  <td>{date(i.invoice_date)}</td>
                  <td>{date(i.due_date)}</td>
                  <td>
                    <Badge value={i.status} />
                  </td>
                  <td className="num">{money(i.total)}</td>
                  <td className="num">{money(i.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>Nothing invoiced yet. Invoices are made when items arrive and ship.</Empty>
        )}
      </div>
    </>
  );
}
