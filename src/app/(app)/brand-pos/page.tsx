import Link from "next/link";
import { Fragment } from "react";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date, label } from "@/lib/format";
import { money } from "@/lib/money";
import { groupByStage } from "@/lib/po-status";
import { brandPoTotal } from "@/lib/po-totals";

export const metadata = { title: "Brand POs" };

const FILTERS = [
  ["", "All"],
  ["new", "New"],
  ["submitted", "Submitted"],
  ["confirmed", "Confirmed"],
  ["partially_shipped", "Partially shipped"],
  ["shipped", "Shipped"],
  ["closed", "Closed"],
] as const;

export default async function BrandPosPage({ searchParams }: PageProps<"/brand-pos">) {
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : "";
  const supabase = await createClient();
  let q = supabase.from("v_brand_pos").select("*").order("status").order("po_date", { ascending: false }).limit(300);
  if (status) q = q.eq("status", status);
  const { data } = await q;
  const groups = groupByStage(data ?? [], (b) => b.status);
  return (
    <>
      <PageHead title="Brand POs" sub="Our POs to brands, placed by stores on their own accounts." />
      <Flash searchParams={searchParams} />
      <div className="tabs">
        {FILTERS.map(([v, l]) => (
          <Link key={v} href={v ? `/brand-pos?status=${v}` : "/brand-pos"} className={status === v ? "on" : ""}>
            {l}
          </Link>
        ))}
      </div>
      <div className="card">
        {data?.length ? (
          <Table>
            <thead>
              <tr>
                <th>Our PO</th>
                <th>Customer PO</th>
                <th>Store / brand</th>
                <th>Date</th>
                <th>Status</th>
                <th className="num">Shipped</th>
                <th className="num">Back order</th>
                <th className="num">Store cost</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.stage}>
                  <tr className="group">
                    <th scope="rowgroup" colSpan={8}>
                      {label(g.stage)} <span className="note">{g.rows.length}</span>
                    </th>
                  </tr>
                  {g.rows.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <Link href={`/brand-pos/${b.id}`}>{b.our_po_number}</Link>
                        {b.store_po_number && <div className="note">Store PO {b.store_po_number}</div>}
                        {b.has_override && <div className="badge warn">Discount overridden</div>}
                      </td>
                      <td>
                        <Link href={`/orders/${b.customer_po_id}`}>{b.customer_po_number}</Link>
                        <div className="note">{b.customer}</div>
                      </td>
                      <td>
                        {b.store}
                        <div className="note">
                          {b.brand} · {b.account_number}
                        </div>
                      </td>
                      <td>{date(b.po_date)}</td>
                      <td>
                        <Badge value={b.status} />
                      </td>
                      <td className="num">
                        {b.qty_received} of {brandPoTotal(b)}
                      </td>
                      <td className="num">{b.qty_on_back_order}</td>
                      <td className="num">{Number(b.store_cost) ? money(b.store_cost) : <span className="note">Not priced yet</span>}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>No brand POs{status ? " with this status" : ""}.</Empty>
        )}
      </div>
    </>
  );
}
