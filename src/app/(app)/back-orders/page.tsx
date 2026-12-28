import Link from "next/link";
import { Bulk, BulkAction, BulkBar, Tick, TickAll } from "@/components/bulk";
import { Flash } from "@/components/flash";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { Empty, PageHead, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { closeBackOrders, setBackOrderStatuses } from "../bulk-actions";
import { closeBackOrder } from "../order-actions";

export const metadata = { title: "Back orders" };

export default async function BackOrdersPage({ searchParams }: PageProps<"/back-orders">) {
  const supabase = await createClient();
  const { data } = await supabase.from("v_back_orders").select("*").order("brand").order("store").order("po_date");
  const total = (data ?? []).reduce((s, r) => s + r.qty_open, 0);
  return (
    <>
      <PageHead title="Back orders" sub={`${total} frames marked backordered, by brand, store account and customer PO.`} />
      <Flash searchParams={searchParams} />
      <div className="card">
        {data?.length ? (
          <Bulk
            noun={["back order", "back orders"]}
            items={data.map((r) => ({ id: r.brand_po_line_id, name: `${r.brand} ${r.frame} on ${r.our_po_number}` }))}
          >
            <BulkBar>
              <BulkAction
                label="Change status"
                action={setBackOrderStatuses}
                targets={Object.fromEntries(data.map((r) => [r.brand_po_line_id, [`${r.brand_po_id}:${r.brand_po_line_id}`]]))}
                skipped="closed"
              >
                <div className="row">
                  <label>
                    Status
                    <select name="status">
                      <option value="in_stock">In stock</option>
                      <option value="backordered">Backordered</option>
                      <option value="discontinued">Discontinued</option>
                    </select>
                  </label>
                  <label>
                    Note
                    <input name="note" />
                  </label>
                </div>
                <p className="note">Discontinued closes them for good and can&apos;t be undone; the customer isn&apos;t billed for them.</p>
              </BulkAction>
              <BulkAction
                label="Close"
                title="Close"
                action={closeBackOrders}
                targets={Object.fromEntries(data.map((r) => [r.brand_po_line_id, [`${r.brand_po_line_id}:${r.qty_open}`]]))}
                skipped="closed"
                submit="Close back orders"
              >
                <p className="note">Takes every open frame on these lines off back order for good.</p>
                <div className="row">
                  <label>
                    Reason
                    <select name="reason">
                      <option value="closed_short">Close short</option>
                      <option value="cancelled">Cancel</option>
                    </select>
                  </label>
                  <label>
                    Note
                    <input name="note" required />
                  </label>
                </div>
              </BulkAction>
            </BulkBar>
            <Table>
              <thead>
                <tr>
                  <th className="tick">
                    <TickAll />
                  </th>
                  <th>Brand</th>
                  <th>Store account</th>
                  <th>Customer PO</th>
                  <th>Brand PO</th>
                  <th>Frame</th>
                  <th className="num">Open</th>
                  <th className="num">Age</th>
                  <th aria-label="Close" />
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.brand_po_line_id}>
                    <td className="tick">
                      <Tick id={r.brand_po_line_id} />
                    </td>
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
                      <Modal secondary trigger="Close" icon="close" title={`Close ${r.frame}`}>
                        <form action={closeBackOrder} className="form">
                          <input type="hidden" name="back" value="/back-orders" />
                          <input type="hidden" name="brand_po_line_id" value={r.brand_po_line_id} />
                          <p className="note">
                            {r.qty_open} of {r.qty_ordered} still open on {r.our_po_number}. Closing takes them off back order for good.
                          </p>
                          <div className="row">
                            <label>
                              Frames
                              <input name="quantity" type="number" min={1} max={r.qty_open} defaultValue={r.qty_open} />
                            </label>
                            <label>
                              Reason
                              <select name="reason">
                                <option value="closed_short">Close short</option>
                                <option value="cancelled">Cancel</option>
                              </select>
                            </label>
                          </div>
                          <label>
                            Note
                            <input name="note" required />
                          </label>
                          <div>
                            <SubmitButton>Close back order</SubmitButton>
                          </div>
                        </form>
                      </Modal>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Bulk>
        ) : (
          <Empty>No back orders.</Empty>
        )}
      </div>
    </>
  );
}
