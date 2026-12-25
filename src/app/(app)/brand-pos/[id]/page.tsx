import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { Icon } from "@/components/icons";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, Empty, PageHead, todayISO, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, lineLabel } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { saveBrandPoPricing, saveLineStatuses, submitBrandPo, updateStorePoNumber } from "../../flow-actions";

const STATUSES = ["pending", "in_stock", "backordered", "discontinued"] as const;

export default async function BrandPoPage({ params, searchParams }: PageProps<"/brand-pos/[id]">) {
  const { id } = await params;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: bpo }, { data: lines }, { data: receivings }] = await Promise.all([
    supabase.from("v_brand_pos").select("*").eq("id", id).single(),
    supabase.from("v_brand_po_lines").select("*").eq("brand_po_id", id).order("frame"),
    supabase.from("v_receivings").select("*").eq("brand_po_id", id).order("received_on"),
  ]);
  if (!bpo) notFound();
  const newFlow = bpo.brand_discount_pct !== null;
  const invoiced = (receivings ?? []).some((r) => r.invoice_id);
  const open = (lines ?? []).some((l) => l.qty_back_ordered > 0);

  const sent = bpo.submitted_on !== null || bpo.status !== "new";
  const shippedAll = bpo.status === "shipped" || bpo.status === "closed";
  const toInvoice = (receivings ?? []).filter((r) => !r.invoice_id);
  const invoicedAll = shippedAll && toInvoice.length === 0;
  const settableLines = (lines ?? []).some((l) => l.qty_back_ordered > 0 && l.line_status !== "discontinued");
  const step = (n: number, done: boolean, title: string) => (
    <h3>
      <span className="mark">{done ? <Icon name="check" /> : n}</span>
      {title}
      {done && <span className="sr-only">, done</span>}
    </h3>
  );
  const cls = (done: boolean, now: boolean) => `step ${done ? "done" : now ? "now" : ""}`;

  return (
    <>
      <PageHead
        back={{ href: "/brand-pos", label: "Brand POs" }}
        title={`${bpo.brand} ${bpo.our_po_number}`}
        status={<Badge value={bpo.status} />}
        sub={
          <>
            Through {bpo.store} (account {bpo.account_number}) · dated {date(bpo.po_date)} · for{" "}
            <Link href={`/orders/${bpo.customer_po_id}`}>
              {bpo.customer} PO {bpo.customer_po_number}
            </Link>
          </>
        }
      >
        {canDelete && (
          <DeleteButton kind="brand_po" id={id} name={`Brand PO ${bpo.our_po_number}`} after={`/orders/${bpo.customer_po_id}`} />
        )}
      </PageHead>
      <Flash searchParams={searchParams} />

      {newFlow && (
        <div className="card steps">
          <div className={cls(sent, !sent)}>
            {step(1, sent, "Send to the brand")}
            <p className="note">
              {bpo.submitted_on ? `Submitted ${date(bpo.submitted_on)}. ` : "Download the file, send it, then mark it submitted. "}
              Columns follow <Link href={`/stores/${bpo.store_id}`}>{bpo.store}&apos;s rules</Link>.
            </p>
            <form action={submitBrandPo} className="btns">
              <a className="btn secondary" href={`/brand-pos/${id}/file`}>
                <Icon name="download" />
                {bpo.file_name}
              </a>
              {!bpo.submitted_on && (
                <>
                  <input type="hidden" name="brand_po_id" value={id} />
                  <input type="date" name="submitted_on" defaultValue={todayISO()} aria-label="Sent on" />
                  <SubmitButton className={sent ? "secondary" : undefined}>Mark submitted</SubmitButton>
                </>
              )}
            </form>
          </div>
          <div className={cls(shippedAll, sent && !shippedAll)}>
            {step(2, shippedAll, "Receive the brand invoice")}
            <p className="note">
              {bpo.qty_received} of {bpo.qty_ordered} frames shipped
              {open ? `, ${bpo.qty_back_ordered} still open.` : ". Nothing left to receive."}
            </p>
            <div className="meter" aria-hidden="true">
              <i style={{ width: `${bpo.qty_ordered ? (bpo.qty_received / bpo.qty_ordered) * 100 : 0}%` }} />
            </div>
            {open && (
              <div className="btns">
                <Link className={sent ? "btn" : "btn secondary"} href={`/brand-pos/${id}/receive`}>
                  Receive items
                </Link>
              </div>
            )}
          </div>
          <div className={cls(invoicedAll, toInvoice.length > 0)}>
            {step(3, invoicedAll, "Invoice the customer")}
            <p className="note">
              {toInvoice.length
                ? `${toInvoice.length} shipment${toInvoice.length === 1 ? "" : "s"} ready to invoice.`
                : receivings?.length
                  ? "Every shipment so far is invoiced."
                  : "Each shipment gets its own invoice, on 30-day terms."}
            </p>
            {toInvoice.length > 0 && (
              <div className="btns">
                <Link className="btn secondary" href={`/receivings/${toInvoice[0].id}`}>
                  Create invoice
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="split">
        <div>
          <form action={saveLineStatuses} className="card">
            <input type="hidden" name="brand_po_id" value={id} />
            <CardHead title="Frames">
              {settableLines && (
                <>
                  {/* Save comes first: it is what Enter in a note presses. */}
                  <SubmitButton>Save statuses</SubmitButton>
                  <SubmitButton className="secondary" name="set_all" value="in_stock">
                    Mark all in stock
                  </SubmitButton>
                </>
              )}
            </CardHead>
            <Table>
              <thead>
                <tr>
                  <th>Frame</th>
                  <th className="num">Ordered</th>
                  <th className="num">Shipped</th>
                  <th className="num">Open</th>
                  <th>Status</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {lines?.map((l) => {
                  const settable = l.qty_back_ordered > 0 && l.line_status !== "discontinued";
                  return (
                    <tr key={l.id}>
                      <td>
                        {l.frame}
                        {l.upc && <div className="note">{l.upc}</div>}
                      </td>
                      <td className="num">{l.qty_ordered}</td>
                      <td className="num">{l.qty_received}</td>
                      <td className="num">{l.qty_back_ordered}</td>
                      <td>
                        {settable ? (
                          <>
                            <input type="hidden" name="line" value={l.id} />
                            <select name={`status_${l.id}`} defaultValue={l.line_status} aria-label="Status">
                              {STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {lineLabel(s)}
                                </option>
                              ))}
                            </select>
                          </>
                        ) : (
                          <Badge value={l.shown_status} text={lineLabel(l.shown_status)} />
                        )}
                      </td>
                      <td>
                        {settable ? <input name={`note_${l.id}`} defaultValue={l.status_note ?? ""} aria-label="Note" /> : l.status_note}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            {settableLines && (
              <p className="note" style={{ marginTop: 14 }}>
                Discontinued closes the line for good; the customer isn&apos;t billed for it.
              </p>
            )}
          </form>

          <div className="card">
            <CardHead title="Shipments" />
            {receivings?.length ? (
              <Table>
                <thead>
                  <tr>
                    <th>Received and shipped</th>
                    <th>Brand invoice</th>
                    <th className="num">Items</th>
                    <th>Customer invoice</th>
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
                      <td>
                        {r.invoice_id ? (
                          <Link href={`/invoices/${r.invoice_id}`}>{r.invoice_number}</Link>
                        ) : (
                          <Link href={`/receivings/${r.id}`}>Create invoice</Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <Empty>Nothing received yet.</Empty>
            )}
          </div>
        </div>

        <div>
          {newFlow && (
            <div className="card">
              <CardHead title="Pricing for this PO" />
              <form action={saveBrandPoPricing} className="form">
                <input type="hidden" name="brand_po_id" value={id} />
                <div className="row">
                  <label>
                    Discount we get %
                    <input
                      name="brand_discount_pct"
                      className="amt"
                      defaultValue={pct(bpo.brand_discount_pct).replace("%", "")}
                      disabled={invoiced}
                    />
                  </label>
                  <label>
                    Discount customer gets %
                    <input
                      name="customer_discount_pct"
                      className="amt"
                      defaultValue={pct(bpo.customer_discount_pct).replace("%", "")}
                      disabled={invoiced}
                    />
                  </label>
                </div>
                <div className="row">
                  <label>
                    Our profit
                    <select name="profit_type" defaultValue={bpo.profit_type ?? "pct"} disabled={invoiced}>
                      <option value="pct">% of the customer&apos;s price</option>
                      <option value="per_frame">$ per frame</option>
                    </select>
                  </label>
                  <label>
                    Amount
                    <input
                      name="profit_value"
                      className="amt"
                      defaultValue={bpo.profit_type === "per_frame" ? bpo.profit_value : pct(bpo.profit_value).replace("%", "")}
                      disabled={invoiced}
                    />
                  </label>
                </div>
                {invoiced ? (
                  <p className="note">Locked: part of this PO is invoiced.</p>
                ) : (
                  <div>
                    <SubmitButton className="secondary">Save pricing</SubmitButton>
                  </div>
                )}
              </form>
            </div>
          )}
          <div className="card">
            <CardHead title="Details" />
            <form action={updateStorePoNumber} className="form">
              <input type="hidden" name="id" value={id} />
              <label>
                Store&apos;s own PO number
                <input name="store_po_number" defaultValue={bpo.store_po_number ?? ""} />
              </label>
              <label>
                Notes
                <input name="notes" defaultValue={bpo.notes ?? ""} />
              </label>
              <div>
                <SubmitButton className="secondary">Save</SubmitButton>
              </div>
            </form>
            {!newFlow && (
              <p className="note">This PO was entered before uploads, with typed list costs: {money(bpo.store_cost)} store cost.</p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
