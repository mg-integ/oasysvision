import Link from "next/link";
import { Bulk, BulkBar, BulkDelete, Tick, TickAll } from "@/components/bulk";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, Empty, PageHead, todayISO, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, label } from "@/lib/format";
import { money } from "@/lib/money";
import { clearOnlineProblem, recordPayment } from "../order-actions";

const ONLINE: Record<string, [string, string]> = {
  action_needed: ["warn", "Waiting on customer"],
  processing: ["ok", "On its way"],
  failed: ["bad", "Failed"],
};

export const metadata = { title: "Customer payments" };

export default async function PaymentsPage({ searchParams }: PageProps<"/payments">) {
  const sp = await searchParams;
  const customerId = typeof sp.customer === "string" ? sp.customer : "";
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: customers }, { data: open }, { data: recent }, { data: online }] = await Promise.all([
    supabase.from("customers").select("id, company_name").order("company_name"),
    customerId
      ? supabase.from("v_invoices").select("*").eq("customer_id", customerId).neq("aging_bucket", "paid").order("due_date")
      : Promise.resolve({ data: [] as Record<string, string>[] }),
    supabase
      .from("customer_payments")
      .select("id, received_on, method, amount::text, card_surcharge::text, reference, customers(company_name)")
      .order("received_on", { ascending: false })
      .limit(100),
    // Paid ones are in the list of payments; this is what's on its way or needs a person.
    supabase
      .from("online_payments")
      .select("id, invoice_id, invoice_number, method, status, amount::text, card_fee::text, paid_with, failure, problem, created_at, customers(company_name)")
      .or("status.in.(action_needed,processing,failed),problem.not.is.null")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  // A failed try stops being news after two weeks.
  const twoWeeksAgo = new Date(new Date(todayISO()).getTime() - 14 * 86_400_000).toISOString();
  const watch = online?.filter((o) => o.problem || o.status !== "failed" || o.created_at > twoWeeksAgo);

  return (
    <>
      <PageHead
        title="Customer payments"
        sub="Record ACH, card or other payments against invoices. Card surcharges never count as profit."
      />
      <Flash searchParams={searchParams} />
      <form className="card row">
        <label style={{ maxWidth: 360 }}>
          Record a payment from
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
          <CardHead title="New payment" note="The amounts applied must add up to the payment amount." />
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
              <Table>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Due</th>
                    <th className="num">Balance</th>
                    <th className="num">Apply $</th>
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
                      <td className="num">
                        <input
                          className="amt"
                          aria-label={`Apply to ${i.invoice_number}`}
                          name={`alloc_${i.id}`}
                          inputMode="decimal"
                          placeholder={i.balance}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div>
                <SubmitButton>Record payment</SubmitButton>
              </div>
            </form>
          ) : (
            <Empty>This customer has no unpaid invoices.</Empty>
          )}
        </div>
      )}

      {!!watch?.length && (
        <div className="card">
          <CardHead title="Online payments to watch" note="On their way, failed, or in need of a look. Money that arrives is recorded by itself." />
          <Table>
            <thead>
              <tr>
                <th>Started</th>
                <th>Customer</th>
                <th>Invoice</th>
                <th>Status</th>
                <th className="num">Amount</th>
                <th className="num">Card fee</th>
              </tr>
            </thead>
            <tbody>
              {watch.map((o) => (
                <tr key={o.id}>
                  <td>{date(o.created_at.slice(0, 10))}</td>
                  <td>{(o.customers as unknown as { company_name: string } | null)?.company_name}</td>
                  <td>{o.invoice_id ? <Link href={`/invoices/${o.invoice_id}`}>{o.invoice_number}</Link> : o.invoice_number}</td>
                  <td>
                    {o.problem ? <Badge value="bad" text="Needs a look" /> : <Badge value={ONLINE[o.status][0]} text={ONLINE[o.status][1]} />}
                    <div className="note">{o.problem ?? o.failure ?? o.paid_with}</div>
                    {o.problem && (
                      <form action={clearOnlineProblem}>
                        <input type="hidden" name="id" value={o.id} />
                        <SubmitButton className="secondary small">Mark as handled</SubmitButton>
                      </form>
                    )}
                  </td>
                  <td className="num">{money(o.amount)}</td>
                  <td className="num">{o.card_fee !== "0.00" ? money(o.card_fee) : ""}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}

      <div className="card">
        <CardHead title="Recent payments" />
        {recent?.length ? (
          <Bulk
            noun={["payment", "payments"]}
            items={recent.map((p) => ({
              id: p.id,
              name: `${(p.customers as unknown as { company_name: string } | null)?.company_name ?? "Customer"}, ${money(p.amount)} on ${date(p.received_on)}`,
            }))}
          >
            {canDelete && (
              <BulkBar>
                <BulkDelete kind="payment" />
              </BulkBar>
            )}
            <Table>
              <thead>
                <tr>
                  {canDelete && (
                    <th className="tick">
                      <TickAll />
                    </th>
                  )}
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th className="num">Amount</th>
                  <th className="num">Surcharge</th>
                  {canDelete && <th aria-label="Delete" />}
                </tr>
              </thead>
              <tbody>
                {recent.map((p) => (
                  <tr key={p.id}>
                    {canDelete && (
                      <td className="tick">
                        <Tick id={p.id} />
                      </td>
                    )}
                    <td>{date(p.received_on)}</td>
                    <td>{(p.customers as unknown as { company_name: string } | null)?.company_name}</td>
                    <td>{label(p.method)}</td>
                    <td>{p.reference}</td>
                    <td className="num">{money(p.amount)}</td>
                    <td className="num">{p.card_surcharge !== "0.00" ? money(p.card_surcharge) : ""}</td>
                    {canDelete && (
                      <td className="act">
                        <DeleteButton iconOnly kind="payment" id={p.id} name={`Payment of ${date(p.received_on)}`} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          </Bulk>
        ) : (
          <Empty>No payments yet.</Empty>
        )}
      </div>
    </>
  );
}
