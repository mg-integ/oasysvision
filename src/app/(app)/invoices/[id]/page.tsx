import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { InvoiceDocument } from "@/components/invoice-document";
import { Badge, PageHead, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { loadInvoice } from "@/lib/invoice-data";
import { date, label } from "@/lib/format";
import { money } from "@/lib/money";
import { createCreditNote } from "../../order-actions";

export default async function InvoicePage({ params, searchParams }: PageProps<"/invoices/[id]">) {
  const { id } = await params;
  const data = await loadInvoice(id);
  if (!data) notFound();
  const { inv, lines } = data;
  const supabase = await createClient();
  const [{ data: profit }, { data: credits }, { data: payments }] = await Promise.all([
    supabase.from("v_profit_lines").select("*").eq("invoice_id", id).order("entry_date"),
    supabase.from("credit_notes").select("id, credit_number, credit_date, reason, note, total::text").eq("invoice_id", id).order("credit_date"),
    supabase.from("customer_payment_allocations").select("id, amount::text, customer_payments(received_on, method, reference)").eq("invoice_id", id),
  ]);

  return (
    <>
      <PageHead title={`Invoice ${inv.invoice_number}`} sub={<Link href={`/orders/${inv.customer_po_id}`}>Customer PO {inv.customer_po_number}</Link>}>
        <Badge value={inv.status} />{" "}
        <a className="btn secondary" href={`/print/invoices/${id}`} target="_blank">
          Customer copy (PDF)
        </a>
      </PageHead>
      <Flash searchParams={searchParams} />

      <div className="card">
        <InvoiceDocument inv={inv} lines={lines} company={data.company} billTo={data.billTo} notes={data.notes} />
      </div>

      <div className="card internal">
        <h2 style={{ marginTop: 0 }}>Cost and profit (internal, never on the customer&apos;s copy)</h2>
        <table>
          <thead>
            <tr>
              <th>Line</th>
              <th className="num">Qty</th>
              <th className="num">Revenue</th>
              <th className="num">Store cost</th>
              <th className="num">Profit</th>
              <th>Store payout</th>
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
                    {p.loss_flag && <span className="badge bad"> Payout over profit: review</span>}
                  </div>
                </td>
                <td className="num">{p.quantity}</td>
                <td className="num">{money(p.revenue)}</td>
                <td className="num">{money(p.store_cost)}</td>
                <td className="num">{money(p.profit)}</td>
                <td>
                  {money(p.store_payout)} <span className="note">{label(p.payout_method)}</span>
                </td>
                <td className="num">{money(p.oasys_share)}</td>
                <td className="num">{money(p.owner_share)}</td>
                <td className="num">{money(p.partner_share)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid2">
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Payments</h2>
          {payments?.length ? (
            <ul>
              {payments.map((p) => {
                const cp = p.customer_payments as unknown as { received_on: string; method: string; reference: string | null } | null;
                return (
                  <li key={p.id}>
                    {date(cp?.received_on)} {label(cp?.method)} {money(p.amount)} {cp?.reference && `(${cp.reference})`}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="note">
              No payments yet. <Link href={`/payments?customer=${inv.customer_id}`}>Record a payment</Link>
            </p>
          )}
          <h3>Credit notes</h3>
          {credits?.length ? (
            <ul>
              {credits.map((c) => (
                <li key={c.id}>
                  {c.credit_number} {date(c.credit_date)} {label(c.reason)} {money(c.total)}: {c.note}
                </li>
              ))}
            </ul>
          ) : (
            <p className="note">None.</p>
          )}
        </div>

        <div className="card">
          <h2 style={{ marginTop: 0 }}>Issue a credit note</h2>
          <p className="note">
            Return, defect or unsold: the frames go back to the store, and the store&apos;s cost and payout are reversed. Price correction:
            enter the amount off (before tax); a store paid a percent of profit shares in it.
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
            <table>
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
            </table>
            <label>
              Note (required)
              <input name="note" required />
            </label>
            <div>
              <button className="secondary">Issue credit note</button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
