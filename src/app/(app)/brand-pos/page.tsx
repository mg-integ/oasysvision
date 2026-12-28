import Link from "next/link";
import { Bulk, BulkAction, BulkBar, BulkDelete, Tick, TickAll } from "@/components/bulk";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead, Table, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money } from "@/lib/money";
import { brandPoTotal } from "@/lib/po-totals";
import { submitBrandPos } from "../bulk-actions";

export const metadata = { title: "Brand POs" };

const FILTERS = [
  ["", "All"],
  ["new", "New"],
  ["submitted", "Submitted"],
  ["partially_shipped", "Partially shipped"],
  ["shipped", "Shipped"],
  ["closed", "Closed"],
] as const;

export default async function BrandPosPage({ searchParams }: PageProps<"/brand-pos">) {
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : "";
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  let q = supabase.from("v_brand_pos").select("*").order("po_date", { ascending: false }).limit(300);
  if (status) q = q.eq("status", status);
  const { data } = await q;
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
          <Bulk noun={["brand PO", "brand POs"]} items={data.map((b) => ({ id: b.id, name: `Brand PO ${b.our_po_number}` }))}>
            <BulkBar>
              <BulkAction
                label="Mark submitted"
                action={submitBrandPos}
                targets={Object.fromEntries(data.filter((b) => b.status === "new").map((b) => [b.id, [b.id]]))}
                skipped="already submitted"
              >
                <label>
                  Sent on
                  <input type="date" name="submitted_on" defaultValue={todayISO()} required />
                </label>
              </BulkAction>
              {canDelete && <BulkDelete kind="brand_po" />}
            </BulkBar>
            <Table>
              <thead>
                <tr>
                  <th className="tick">
                    <TickAll />
                  </th>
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
                {data.map((b) => (
                  <tr key={b.id}>
                    <td className="tick">
                      <Tick id={b.id} />
                    </td>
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
                    <td className="num">{b.qty_back_ordered}</td>
                    <td className="num">{Number(b.store_cost) ? money(b.store_cost) : <span className="note">Not priced yet</span>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Bulk>
        ) : (
          <Empty>No brand POs{status ? " with this status" : ""}.</Empty>
        )}
      </div>
    </>
  );
}
