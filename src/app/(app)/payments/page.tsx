import Link from "next/link";
import { Flash } from "@/components/flash";
import { Empty, PageHead, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date, label } from "@/lib/format";
import { money } from "@/lib/money";
import { recordPayment } from "../order-actions";

export const metadata = { title: "Customer payments" };

export default async function PaymentsPage({ searchParams }: PageProps<"/payments">) {
  const sp = await searchParams;
  const customerId = typeof sp.customer === "string" ? sp.customer : "";
  const supabase = await createClient();
  const [{ data: customers }, { data: open }, { data: recent }] = await Promise.all([
    supabase.from("customers").select("id, company_name").order("company_name"),
    customerId
      ? supabase.from("v_invoices").select("*").eq("customer_id", customerId).neq("aging_bucket", "paid").order("due_date")
      : Promise.resolve({ data: [] as Record<string, string>[] }),
    supabase
      .from("customer_payments")
      .select("id, received_on, method, amount::text, card_surcharge::text, reference, customers(company_name)")
      .order("received_on", { ascending: false })
      .limit(30),
  ]);

  return (
    <>
      <PageHead title="Customer payments" sub="Record ACH, card or other payments against invoices. Card surcharges never count as profit." />
      <Flash searchParams={searchParams} />
      <form className="row" style={{ marginBottom: 14 }}>
        <label style={{ maxWidth: 360 }}>
          Customer
          <select name="customer" defaultValue={customerId}>
            <option value="">Choose…</option>
            {customers?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.company_name}
              </option>
            ))}
          </select>
        </label>
        <div>
          <button className="secondary">Show open invoices</button>
        </div>
      </form>

      {customerId && (
        <div className="card">
          {open?.length ? (
            <form action={recordPayment} className="form">
              <input type="hidden" name="customer_id" value={customerId} />
              <div className="row">
                <label>
                  Received
                  <input type="date" name="received_on" defaultValue={todayISO()} required />
                </label>
                <label>
                  Method
                  <select name="method">
                    <option value="ach">ACH</option>
                    <option value="card">Card</option>
                    <option value="check">Check</option>
                    <option value="wire">Wire</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label>
                  Amount applied to invoices $
                  <input name="amount" className="amt" inputMode="decimal" required />
                </label>
                <label>
                  Card surcharge $ (card only)
                  <input name="card_surcharge" className="amt" inputMode="decimal" />
                </label>
                <label>
                  Reference
                  <input name="reference" />
                </label>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Due</th>
                    <th className="num">Balance</th>
                    <th>Apply $</th>
                  </tr>
                </thead>
                <tbody>
                  {open.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <input type="hidden" name="invoice" value={i.id} />
                        <Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link>
                      </td>
                      <td>{date(i.due_date)}</td>
                      <td className="num">{money(i.balance)}</td>
                      <td>
                        <input className="amt" name={`alloc_${i.id}`} inputMode="decimal" placeholder={i.balance} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="note">The amounts applied must add up to the payment amount.</p>
              <div>
                <button>Record payment</button>
              </div>
            </form>
          ) : (
            <Empty>This customer has no unpaid invoices.</Empty>
          )}
        </div>
      )}

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Recent payments</h2>
        {recent?.length ? (
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Customer</th>
                <th>Method</th>
                <th>Reference</th>
                <th className="num">Amount</th>
                <th className="num">Surcharge</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((p) => (
                <tr key={p.id}>
                  <td>{date(p.received_on)}</td>
                  <td>{(p.customers as unknown as { company_name: string } | null)?.company_name}</td>
                  <td>{label(p.method)}</td>
                  <td>{p.reference}</td>
                  <td className="num">{money(p.amount)}</td>
                  <td className="num">{p.card_surcharge !== "0.00" ? money(p.card_surcharge) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No payments yet.</Empty>
        )}
      </div>
    </>
  );
}
