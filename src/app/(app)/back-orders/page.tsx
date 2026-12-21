import Link from "next/link";
import { Flash } from "@/components/flash";
import { Empty, PageHead } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { closeBackOrder } from "../order-actions";

export const metadata = { title: "Back orders" };

export default async function BackOrdersPage({ searchParams }: PageProps<"/back-orders">) {
  const supabase = await createClient();
  const { data } = await supabase.from("v_back_orders").select("*").order("brand").order("store").order("po_date");
  const total = (data ?? []).reduce((s, r) => s + r.qty_open, 0);
  return (
    <>
      <PageHead title="Back orders" sub={`${total} frames still open, by brand, store account and customer PO.`} />
      <Flash searchParams={searchParams} />
      <div className="card">
        {data?.length ? (
          <table>
            <thead>
              <tr>
                <th>Brand</th>
                <th>Store account</th>
                <th>Customer PO</th>
                <th>Brand PO</th>
                <th>Frame</th>
                <th className="num">Open</th>
                <th className="num">Age</th>
                <th>Cancel or close short</th>
              </tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.brand_po_line_id}>
                  <td>{r.brand}</td>
                  <td>
                    {r.store}
                    <div className="note">{r.account_number}</div>
                  </td>
                  <td>
                    <Link href={`/orders/${r.customer_po_id}`}>{r.customer_po_number}</Link>
                    <div className="note">{r.customer}</div>
                  </td>
                  <td>
                    <Link href={`/brand-pos/${r.brand_po_id}`}>{r.our_po_number}</Link>
                    <div className="note">{date(r.po_date)}</div>
                  </td>
                  <td>{r.frame}</td>
                  <td className="num">
                    <strong>{r.qty_open}</strong>
                    <div className="note">of {r.qty_ordered}</div>
                  </td>
                  <td className="num">{r.age_days} days</td>
                  <td>
                    <form action={closeBackOrder} className="row">
                      <input type="hidden" name="back" value="/back-orders" />
                      <input type="hidden" name="brand_po_line_id" value={r.brand_po_line_id} />
                      <input className="qty" name="quantity" type="number" min={1} max={r.qty_open} defaultValue={r.qty_open} aria-label="Quantity" />
                      <select name="reason" aria-label="Reason">
                        <option value="closed_short">Close short</option>
                        <option value="cancelled">Cancel</option>
                      </select>
                      <input name="note" placeholder="Note (required)" required aria-label="Note" />
                      <button className="secondary small">Close</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No back orders.</Empty>
        )}
      </div>
    </>
  );
}
