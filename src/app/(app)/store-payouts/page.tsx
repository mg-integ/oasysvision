import Link from "next/link";
import { Bulk, BulkBar, BulkDelete, Tick, TickAll } from "@/components/bulk";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { CardHead, Empty, PageHead, todayISO, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, label } from "@/lib/format";
import { money } from "@/lib/money";
import { recordStorePayout } from "../order-actions";

export const metadata = { title: "Store payouts" };

export default async function StorePayoutsPage({ searchParams }: PageProps<"/store-payouts">) {
  const sp = await searchParams;
  const storeId = typeof sp.store === "string" ? sp.store : "";
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: balances }, { data: lines }, { data: recent }] = await Promise.all([
    supabase.from("v_store_balances").select("*").order("store"),
    storeId
      ? supabase.from("v_profit_lines").select("*").eq("store_id", storeId).eq("store_paid", false).order("entry_date")
      : Promise.resolve({ data: [] as Record<string, never>[] }),
    supabase
      .from("store_payouts")
      .select("id, paid_on, method, amount::text, reference, stores(name)")
      .order("paid_on", { ascending: false })
      .limit(100),
  ]);

  return (
    <>
      <PageHead
        title="Store payouts"
        sub="We pay each store its cost plus its payout once the customer has paid. Credits for returned frames net off."
      />
      <Flash searchParams={searchParams} />
      <div className="card">
        <Table>
          <thead>
            <tr>
              <th>Store</th>
              <th className="num">Due now</th>
              <th className="num">Waiting on customer payment</th>
              <th className="num">Paid to date</th>
            </tr>
          </thead>
          <tbody>
            {balances?.map((b) => (
              <tr key={b.store_id}>
                <td>
                  <Link href={`/store-payouts?store=${b.store_id}`}>{b.store}</Link>
                </td>
                <td className="num">{money(b.due_now)}</td>
                <td className="num">{money(b.not_yet_due)}</td>
                <td className="num">{money(b.paid_to_date)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>

      {storeId && (
        <div className="card">
          <CardHead
            title={`Unpaid lines for ${balances?.find((b) => b.store_id === storeId)?.store ?? "this store"}`}
            note="The payout is the total owed on the ticked lines, worked out by the database."
          />
          {lines?.length ? (
            <form action={recordStorePayout} className="form">
              <input type="hidden" name="store_id" value={storeId} />
              <Table>
                <thead>
                  <tr>
                    <th>Pay</th>
                    <th>Date</th>
                    <th>Invoice</th>
                    <th>Frame</th>
                    <th className="num">Qty</th>
                    <th className="num">Store cost</th>
                    <th className="num">Payout</th>
                    <th className="num">Owed</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        <input
                          type="checkbox"
                          name="profit_line"
                          value={l.id}
                          defaultChecked={l.invoice_status === "paid"}
                          aria-label="Pay this line"
                        />
                      </td>
                      <td>{date(l.entry_date)}</td>
                      <td>
                        <Link href={`/invoices/${l.invoice_id}`}>{l.is_credit ? l.credit_number : l.invoice_number}</Link>
                        <div className="note">{l.invoice_status === "paid" ? "Customer paid" : "Customer not paid yet"}</div>
                      </td>
                      <td>{l.frame}</td>
                      <td className="num">{l.quantity}</td>
                      <td className="num">{money(l.store_cost)}</td>
                      <td className="num">
                        {money(l.store_payout)}
                        <div className="note">{label(l.payout_method)}</div>
                      </td>
                      <td className="num">{money(l.owed_to_store)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="row">
                <label>
                  Paid on
                  <input type="date" name="paid_on" defaultValue={todayISO()} required />
                </label>
                <label>
                  Method
                  <select name="method">
                    <option value="ach">ACH</option>
                    <option value="check">Check</option>
                    <option value="wire">Wire</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label>
                  Reference
                  <input name="reference" />
                </label>
              </div>
              <div>
                <SubmitButton>Record payout</SubmitButton>
              </div>
            </form>
          ) : (
            <Empty>Nothing unpaid for this store.</Empty>
          )}
        </div>
      )}

      <div className="card">
        <CardHead title="Recent payouts" />
        {recent?.length ? (
          <Bulk
            noun={["payout", "payouts"]}
            items={recent.map((p) => ({
              id: p.id,
              name: `${(p.stores as unknown as { name: string } | null)?.name ?? "Store"}, ${money(p.amount)} on ${date(p.paid_on)}`,
            }))}
          >
            {canDelete && (
              <BulkBar>
                <BulkDelete kind="payout" />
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
                  <th>Store</th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th className="num">Amount</th>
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
                    <td>{date(p.paid_on)}</td>
                    <td>{(p.stores as unknown as { name: string } | null)?.name}</td>
                    <td>{label(p.method)}</td>
                    <td>{p.reference}</td>
                    <td className="num">{money(p.amount)}</td>
                    {canDelete && (
                      <td className="act">
                        <DeleteButton iconOnly kind="payout" id={p.id} name={`Payout of ${date(p.paid_on)}`} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          </Bulk>
        ) : (
          <Empty>No payouts yet.</Empty>
        )}
      </div>
    </>
  );
}
