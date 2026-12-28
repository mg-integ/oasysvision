import Link from "next/link";
import { Fragment } from "react";
import { Bulk, BulkAction, BulkBar, BulkDelete, Tick, TickAll } from "@/components/bulk";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead, Table, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, label } from "@/lib/format";
import { customerPoStage, groupByStage } from "@/lib/po-status";
import { customerPoTotal } from "@/lib/po-totals";
import { confirmBrandPos, submitBrandPos } from "../bulk-actions";

export const metadata = { title: "Customer POs" };

type Row = {
  id: string;
  po_number: string;
  po_date: string;
  customers: { company_name: string } | null;
  customer_po_lines: Parameters<typeof customerPoTotal>[0];
  brand_pos: { id: string; our_po_number: string; status: string }[];
};

export default async function OrdersPage({ searchParams }: PageProps<"/orders">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  let query = supabase
    .from("customer_pos")
    .select("id, po_number, po_date, customers(company_name), customer_po_lines(quantity, brand_po_lines(qty_closed)), brand_pos(id, our_po_number, status)")
    .order("po_date", { ascending: false })
    .limit(200);
  if (q) {
    const { data: ids } = await supabase.rpc("ov_find_orders", { p_query: q });
    query = query.in("id", (ids as string[] | null) ?? []);
  }
  const { data } = await query;
  const rows = (data ?? []) as unknown as Row[];
  const groups = groupByStage(rows, (r) => customerPoStage(r.brand_pos.map((b) => b.status)));
  return (
    <>
      <PageHead title="Customer POs" sub={q ? `Orders matching “${q}”.` : "Every order by status, with the brand POs made from it."}>
        {q && (
          <Link className="btn secondary" href="/orders">
            Show all orders
          </Link>
        )}
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="card">
        {rows.length ? (
          <Bulk noun={["customer PO", "customer POs"]} items={rows.map((r) => ({ id: r.id, name: `Customer PO ${r.po_number}` }))}>
            <BulkBar>
              <BulkAction
                label="Mark brand POs submitted"
                action={submitBrandPos}
                targets={Object.fromEntries(rows.map((r) => [r.id, r.brand_pos.filter((b) => b.status === "new").map((b) => b.id)]))}
                skipped="without a new brand PO to submit"
                submit="Mark submitted"
              >
                <p>Every new brand PO on these orders is marked as sent to its brand.</p>
                <label>
                  Sent on
                  <input type="date" name="submitted_on" defaultValue={todayISO()} required />
                </label>
              </BulkAction>
              <BulkAction
                label="Mark brand POs confirmed"
                action={confirmBrandPos}
                targets={Object.fromEntries(
                  rows.map((r) => [r.id, r.brand_pos.filter((b) => b.status === "new" || b.status === "submitted").map((b) => b.id)]),
                )}
                skipped="without a brand PO to confirm"
                submit="Mark confirmed"
              >
                <p>Every brand PO on these orders is confirmed. Items become in stock, except those marked backordered or discontinued.</p>
                <label>
                  Confirmed on
                  <input type="date" name="confirmed_on" defaultValue={todayISO()} required />
                </label>
              </BulkAction>
              {canDelete && <BulkDelete kind="customer_po" />}
            </BulkBar>
            <Table>
              <thead>
                <tr>
                  <th className="tick">
                    <TickAll />
                  </th>
                  <th>Customer PO</th>
                  <th>Customer</th>
                  <th>Date</th>
                  <th className="num">Frames</th>
                  <th>Brand POs</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <Fragment key={g.stage}>
                    <tr className="group">
                      <td className="tick">
                        <TickAll ids={g.rows.map((r) => r.id)} label={`Select all ${label(g.stage)}`} />
                      </td>
                      <th scope="rowgroup" colSpan={5}>
                        {label(g.stage)} <span className="note">{g.rows.length}</span>
                      </th>
                    </tr>
                    {g.rows.map((r) => (
                      <tr key={r.id}>
                        <td className="tick">
                          <Tick id={r.id} />
                        </td>
                        <td>
                          <Link href={`/orders/${r.id}`}>{r.po_number}</Link>
                        </td>
                        <td>{r.customers?.company_name}</td>
                        <td>{date(r.po_date)}</td>
                        <td className="num">{customerPoTotal(r.customer_po_lines)}</td>
                        <td>
                          {r.brand_pos.length === 0 && <span className="badge warn">None yet</span>}
                          <div className="po-list">
                            {r.brand_pos.map((b) => (
                              <div key={b.id}>
                                <Link href={`/brand-pos/${b.id}`}>{b.our_po_number}</Link> <Badge value={b.status} />
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </Table>
          </Bulk>
        ) : (
          <Empty>{q ? "No orders match that number." : "No customer POs yet."}</Empty>
        )}
      </div>
    </>
  );
}
