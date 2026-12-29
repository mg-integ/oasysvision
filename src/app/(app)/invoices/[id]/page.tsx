import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { Icon } from "@/components/icons";
import { InvoiceDocument } from "@/components/invoice-document";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { CopyButton } from "@/components/copy-button";
import { Badge, CardHead, Empty, InvoiceBadge, PageHead, todayISO, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { invoiceTitle, loadInvoice } from "@/lib/invoice-data";
import { date, dateTime, label } from "@/lib/format";
import { mailReady } from "@/lib/mailer";
import { money, sumMoney } from "@/lib/money";
import { createCreditNote, sendInvoice, updateInvoice } from "../../order-actions";
import { InvoiceDates } from "./invoice-dates";

export async function generateMetadata({ params }: PageProps<"/invoices/[id]">): Promise<Metadata> {
  const { id } = await params;
  return { title: { absolute: await invoiceTitle(id) } };
}

export default async function InvoicePage({ params, searchParams }: PageProps<"/invoices/[id]">) {
  const { id } = await params;
  const data = await loadInvoice(id);
  if (!data) notFound();
  const { inv, lines } = data;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: profit }, { data: credits }, { data: payments }, { data: emails }, { data: coming }] = await Promise.all([
    supabase.from("v_profit_lines").select("*").eq("invoice_id", id).order("entry_date").order("frame"),
    supabase
      .from("credit_notes")
      .select("id, credit_number, credit_date, reason, note, total::text")
      .eq("invoice_id", id)
      .order("credit_date"),
    supabase
      .from("customer_payment_allocations")
      .select("id, payment_id, amount::text, customer_payments(received_on, method, reference)")
      .eq("invoice_id", id),
    supabase.from("invoice_emails").select("id, sent_to, error, created_at").eq("invoice_id", id).order("created_at", { ascending: false }),
    supabase.from("online_payments").select("id, method, amount::text, created_at").eq("invoice_id", id).eq("status", "processing"),
  ]);

  const total = (column: string) => sumMoney((profit ?? []).map((p) => p[column] as string));

  // Printing this page gives the customer's copy: everything internal is marked noprint.
  return (
    <>
      <div className="noprint">
        <PageHead
          back={{ href: "/invoices", label: "Invoices" }}
          title={`Invoice ${inv.invoice_number}`}
          status={<InvoiceBadge status={inv.status} emailedAt={inv.emailed_at} />}
          sub={<Link href={`/orders/${inv.customer_po_id}`}>Customer PO {inv.customer_po_number}</Link>}
        >
          {canDelete && (
            <DeleteButton
              kind="invoice"
              id={id}
              name={`Invoice ${inv.invoice_number}`}
              after={inv.receiving_id ? `/receivings/${inv.receiving_id}` : "/invoices"}
            />
          )}
          <Modal secondary icon="edit" trigger="Edit" title={`Edit invoice ${inv.invoice_number}`}>
            <form action={updateInvoice} className="form">
              <input type="hidden" name="invoice_id" value={id} />
              <input type="hidden" name="invoice_number" value={inv.invoice_number} />
              <div className="row">
                <InvoiceDates invoiceDate={inv.invoice_date} dueDate={inv.due_date} />
                <label>
                  Shipping $
                  <input name="shipping_amount" className="amt" inputMode="decimal" defaultValue={inv.shipping_amount} required />
                </label>
              </div>
              <Table>
                <thead>
                  <tr>
                    <th>Frame</th>
                    <th className="num">Qty</th>
                    <th>Price each $</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {l.description}
                        {l.upc && <div className="note">{l.upc}</div>}
                      </td>
                      <td className="num">{l.quantity}</td>
                      <td>
                        <input type="hidden" name="line" value={l.id} />
                        <input
                          className="amt"
                          name={`price_${l.id}`}
                          inputMode="decimal"
                          defaultValue={l.unit_price}
                          aria-label={`Price of ${l.description}`}
                          required
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <label>
                Notes on the invoice
                <input name="notes" defaultValue={data.notes ?? ""} />
              </label>
              <p className="note">Profit and the store&apos;s share follow the new prices.</p>
              <div className="actions">
                <SubmitButton name="then" value="close">
                  Save and close
                </SubmitButton>
                <SubmitButton name="then" value="stay" className="secondary">
                  Save
                </SubmitButton>
              </div>
            </form>
          </Modal>
          <Modal secondary trigger="Credit note" title="Issue a credit note">
            <div className="form">
              <p className="note">
                Return, defect or unsold: the frames go back to the store, and the store&apos;s cost and payout are reversed. Price
                correction: enter the amount off; a store paid a percent of profit shares in it.
              </p>
              <form action={createCreditNote} className="form">
                <input type="hidden" name="invoice_id" value={id} />
                <div className="row">
                  <label>
                    Reason
                    <select name="reason">
                      <option value="return">Return</option>
                      <option value="defect">Defect</option>
                      <option value="unsold">Unsold</option>
                      <option value="price_correction">Price correction</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label>
                    Date
                    <input type="date" name="credit_date" defaultValue={todayISO()} required />
                  </label>
                  <label>
                    Shipping credited $
                    <input name="shipping_amount" className="amt" inputMode="decimal" />
                  </label>
                </div>
                <Table>
                  <thead>
                    <tr>
                      <th>Line</th>
                      <th>Frames back</th>
                      <th>Or amount off $</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.id}>
                        <td>
                          <input type="hidden" name="line" value={l.id} />
                          {l.description}
                          <div className="note">
                            {l.qty_returnable} returnable · {money(l.creditable_amount)} creditable
                          </div>
                        </td>
                        <td>
                          <input className="qty" type="number" min={0} max={l.qty_returnable} name={`qty_${l.id}`} defaultValue={0} />
                        </td>
                        <td>
                          <input className="amt" name={`amount_${l.id}`} inputMode="decimal" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <label>
                  Note (required)
                  <input name="note" required />
                </label>
                <div>
                  <SubmitButton>Issue credit note</SubmitButton>
                </div>
              </form>
            </div>
          </Modal>
          {mailReady() && (
            <Modal secondary icon="mail" trigger={inv.emailed_at ? "Email again" : "Email to customer"} title={`Email invoice ${inv.invoice_number}`}>
              <form action={sendInvoice} className="form">
                <input type="hidden" name="invoice_id" value={id} />
                <label>
                  To
                  <input name="to" type="email" multiple defaultValue={data.customerEmail ?? ""} required />
                </label>
                <label>
                  Message (optional)
                  <textarea
                    name="message"
                    placeholder={`Please find attached invoice ${inv.invoice_number} for your PO ${inv.customer_po_number}.`}
                  />
                </label>
                <p className="note">The PDF is attached, and the amount and due date are included.</p>
                <div>
                  <SubmitButton>Send email</SubmitButton>
                </div>
              </form>
            </Modal>
          )}
          {data.payUrl && inv.status !== "paid" && <CopyButton text={data.payUrl}>Copy payment link</CopyButton>}
          <a className="btn secondary" href={`/print/invoices/${id}`}>
            <Icon name="download" />
            Print or save as PDF
          </a>
          <Link className="btn" href="/invoices">
            Save and close
          </Link>
        </PageHead>
        <Flash searchParams={searchParams} />
      </div>

      <div className="card">
        <InvoiceDocument inv={inv} lines={lines} company={data.company} billTo={data.billTo} notes={data.notes} payUrl={data.payUrl} />
      </div>

      <div className="card noprint">
        <CardHead title="Cost and profit" note="Internal. Never on the customer's copy.">
          <strong>Total profit {money(total("profit"))}</strong>
        </CardHead>
        <Table>
          <thead>
            <tr>
              <th>Line</th>
              <th className="num">Qty</th>
              <th className="num">Revenue</th>
              <th className="num">Store cost</th>
              <th className="num">Profit</th>
              <th className="num">Store payout</th>
              <th className="num">Oasys Vision</th>
              <th className="num">Owner</th>
              <th className="num">Partner</th>
            </tr>
          </thead>
          <tbody>
            {profit?.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.frame}
                  <div className="note">
                    {p.is_credit ? `Credit ${p.credit_number}` : p.store}
                    {p.loss_flag && (
                      <>
                        {" "}
                        <Badge value="bad" text="Payout over profit: review" />
                      </>
                    )}
                  </div>
                </td>
                <td className="num">{p.quantity}</td>
                <td className="num">{money(p.revenue)}</td>
                <td className="num">{money(p.store_cost)}</td>
                <td className="num">{money(p.profit)}</td>
                <td className="num">
                  {money(p.store_payout)}
                  <div className="note">{label(p.payout_method)}</div>
                </td>
                <td className="num">{money(p.oasys_share)}</td>
                <td className="num">{money(p.owner_share)}</td>
                <td className="num">{money(p.partner_share)}</td>
              </tr>
            ))}
            <tr className="total">
              <td>Total</td>
              <td className="num">{profit?.reduce((n, p) => n + p.quantity, 0)}</td>
              {(["revenue", "store_cost", "profit", "store_payout", "oasys_share", "owner_share", "partner_share"] as const).map((k) => (
                <td key={k} className="num">
                  {money(total(k))}
                </td>
              ))}
            </tr>
          </tbody>
        </Table>
      </div>

      <div className="grid2 noprint">
        <div className="card">
          <CardHead title="Payments">
            {inv.status !== "paid" && <Link href={`/payments?customer=${inv.customer_id}`}>Record a payment</Link>}
          </CardHead>
          {coming?.map((c) => (
            <p key={c.id} className="note">
              {money(c.amount)} by {label(c.method)} started {date(c.created_at.slice(0, 10))} is on its way.
            </p>
          ))}
          {payments?.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th className="num">Amount</th>
                  {canDelete && <th aria-label="Delete" />}
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => {
                  const cp = p.customer_payments as unknown as { received_on: string; method: string; reference: string | null } | null;
                  return (
                    <tr key={p.id}>
                      <td>{date(cp?.received_on)}</td>
                      <td>{label(cp?.method)}</td>
                      <td>{cp?.reference}</td>
                      <td className="num">{money(p.amount)}</td>
                      {canDelete && (
                        <td className="act">
                          <DeleteButton iconOnly kind="payment" id={p.payment_id} name={`Payment of ${date(cp?.received_on)}`} />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          ) : (
            <Empty>No payments yet.</Empty>
          )}
        </div>

        <div className="card">
          <CardHead title="Credit notes" />
          {credits?.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Credit note</th>
                  <th>Date</th>
                  <th>Reason</th>
                  <th className="num">Amount</th>
                  {canDelete && <th aria-label="Delete" />}
                </tr>
              </thead>
              <tbody>
                {credits.map((c) => (
                  <tr key={c.id}>
                    <td>{c.credit_number}</td>
                    <td>{date(c.credit_date)}</td>
                    <td>
                      {label(c.reason)}
                      <div className="note">{c.note}</div>
                    </td>
                    <td className="num">{money(c.total)}</td>
                    {canDelete && (
                      <td className="act">
                        <DeleteButton iconOnly kind="credit_note" id={c.id} name={`Credit note ${c.credit_number}`} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No credit notes.</Empty>
          )}
        </div>
      </div>

      {!!emails?.length && (
        <div className="card noprint">
          <CardHead title="Emails" />
          <Table>
            <thead>
              <tr>
                <th>When</th>
                <th>To</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {emails.map((e) => (
                <tr key={e.id}>
                  <td>{dateTime(e.created_at)}</td>
                  <td>{e.sent_to}</td>
                  <td>
                    <Badge value={e.error ? "bad" : "ok"} text={e.error ? "Not sent" : "Sent"} />
                    {e.error && <div className="note">{e.error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}
