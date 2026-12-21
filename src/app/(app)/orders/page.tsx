import Link from "next/link";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";

export const metadata = { title: "Customer POs" };

type Row = {
  id: string;
  po_number: string;
  po_date: string;
  customers: { company_name: string } | null;
  customer_po_lines: { quantity: number }[];
  brand_pos: { id: string; our_po_number: string; status: string }[];
};

export default async function OrdersPage({ searchParams }: PageProps<"/orders">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const supabase = await createClient();
  let query = supabase
    .from("customer_pos")
    .select("id, po_number, po_date, customers(company_name), customer_po_lines(quantity), brand_pos(id, our_po_number, status)")
    .order("po_date", { ascending: false })
    .limit(200);
  if (q) {
    const { data: ids } = await supabase.rpc("ov_find_orders", { p_query: q });
    query = query.in("id", (ids as string[] | null) ?? []);
  }
  const { data } = await query;
  const rows = (data ?? []) as unknown as Row[];
  return (
    <>
      <PageHead title="Customer POs" sub="Find an order by the customer's PO number, our brand PO number or the store's PO number.">
        <Link className="btn" href="/orders/new">
          New customer PO
        </Link>
      </PageHead>
      <Flash searchParams={searchParams} />
      <form className="row" style={{ marginBottom: 14 }}>
        <label style={{ maxWidth: 360 }}>
          Search PO number
          <input name="q" defaultValue={q} placeholder="123, OV-PO-1001, store PO…" />
        </label>
        <div>
          <button className="secondary">Search</button>
        </div>
      </form>
      <div className="card">
        {rows.length ? (
          <table>
            <thead>
              <tr>
                <th>Customer PO</th>
                <th>Customer</th>
                <th>Date</th>
                <th className="num">Frames</th>
                <th>Brand POs</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/orders/${r.id}`}>{r.po_number}</Link>
                  </td>
                  <td>{r.customers?.company_name}</td>
                  <td>{date(r.po_date)}</td>
                  <td className="num">{r.customer_po_lines.reduce((s, l) => s + l.quantity, 0)}</td>
                  <td>
                    {r.brand_pos.length === 0 && <span className="badge warn">None yet</span>}
                    {r.brand_pos.map((b) => (
                      <div key={b.id}>
                        <Link href={`/brand-pos/${b.id}`}>{b.our_po_number}</Link> <Badge value={b.status} />
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>{q ? "No orders match that number." : "No customer POs yet."}</Empty>
        )}
      </div>
    </>
  );
}
