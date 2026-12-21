import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { EndTermsForm, TermDates } from "@/components/terms";
import { Empty, PageHead } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { addBrandAccount, addPayoutTerms, addRebateShare, saveStore } from "../../record-actions";

export default async function StorePage({ params, searchParams }: PageProps<"/stores/[id]">) {
  const { id } = await params;
  const here = `/stores/${id}`;
  const supabase = await createClient();
  const [{ data: store }, { data: accounts }, { data: brands }, { data: payouts }, { data: shares }, { data: balance }] =
    await Promise.all([
      supabase.from("stores").select("*").eq("id", id).single(),
      supabase.from("store_brand_accounts").select("id, account_number, notes, brands(name)").eq("store_id", id),
      supabase.from("brands").select("id, name").order("name"),
      supabase
        .from("store_payout_terms")
        .select("id, method, rate_pct::text, flat_amount::text, starts_on, ends_on, note")
        .eq("store_id", id)
        .order("starts_on", { ascending: false }),
      supabase
        .from("store_rebate_share_terms")
        .select("id, share_pct::text, starts_on, ends_on, note")
        .eq("store_id", id)
        .order("starts_on", { ascending: false }),
      supabase.from("v_store_balances").select("*").eq("store_id", id).maybeSingle(),
    ]);
  if (!store) notFound();

  return (
    <>
      <PageHead
        title={store.name}
        sub={
          <>
            Due now {money(balance?.due_now ?? "0")} · not yet due {money(balance?.not_yet_due ?? "0")} · paid to date{" "}
            {money(balance?.paid_to_date ?? "0")}
          </>
        }
      />
      <Flash searchParams={searchParams} />

      <div className="grid2">
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Payout terms</h2>
          <p className="note">
            The terms in force on the customer PO date are saved on each order. Changing them never changes past orders.
          </p>
          {payouts?.length ? (
            <table>
              <tbody>
                {payouts.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <strong>{t.method === "flat_per_frame" ? money(t.flat_amount) : pct(t.rate_pct)}</strong> {label(t.method)}
                      {t.note && <div className="note">{t.note}</div>}
                    </td>
                    <td>
                      <TermDates startsOn={t.starts_on} endsOn={t.ends_on} />
                      <div>
                        <EndTermsForm table="store_payout_terms" id={t.id} back={here} endsOn={t.ends_on} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No payout terms. Orders can&apos;t use this store until terms are added.</Empty>
          )}
          <details>
            <summary>Add payout terms</summary>
            <form action={addPayoutTerms} className="form">
              <input type="hidden" name="store_id" value={id} />
              <input type="hidden" name="back" value={here} />
              <div className="row">
                <label>
                  Method
                  <select name="method">
                    <option value="profit_pct">% of profit</option>
                    <option value="list_cost_pct">% of brand list cost</option>
                    <option value="flat_per_frame">Flat fee per frame ($)</option>
                  </select>
                </label>
                <label>
                  Rate % or fee $
                  <input name="value" inputMode="decimal" required />
                </label>
              </div>
              <div className="row">
                <label>
                  Starts
                  <input type="date" name="starts_on" required />
                </label>
                <label>
                  Ends (optional)
                  <input type="date" name="ends_on" />
                </label>
              </div>
              <label>
                Note
                <input name="note" />
              </label>
              <div>
                <button>Add terms</button>
              </div>
            </form>
          </details>
        </div>

        <div className="card">
          <h2 style={{ marginTop: 0 }}>Rebate share</h2>
          <p className="note">The store&apos;s % of every brand rebate, whatever its payout method.</p>
          {shares?.length ? (
            <table>
              <tbody>
                {shares.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <strong>{pct(t.share_pct)}</strong> to the store
                    </td>
                    <td>
                      <TermDates startsOn={t.starts_on} endsOn={t.ends_on} />
                      <div>
                        <EndTermsForm table="store_rebate_share_terms" id={t.id} back={here} endsOn={t.ends_on} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No rebate share yet.</Empty>
          )}
          <details>
            <summary>Add rebate share</summary>
            <form action={addRebateShare} className="form">
              <input type="hidden" name="store_id" value={id} />
              <input type="hidden" name="back" value={here} />
              <div className="row">
                <label>
                  Store share %
                  <input name="share_pct" inputMode="decimal" required />
                </label>
                <label>
                  Starts
                  <input type="date" name="starts_on" required />
                </label>
                <label>
                  Ends (optional)
                  <input type="date" name="ends_on" />
                </label>
              </div>
              <div>
                <button>Add rebate share</button>
              </div>
            </form>
          </details>
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Brand accounts</h2>
        <p className="note">Account numbers only. Brand account passwords are never stored here.</p>
        {accounts?.length ? (
          <table>
            <thead>
              <tr>
                <th>Brand</th>
                <th>Account number</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id}>
                  <td>{(a.brands as unknown as { name: string } | null)?.name}</td>
                  <td>{a.account_number}</td>
                  <td>{a.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No brand accounts yet.</Empty>
        )}
        <form action={addBrandAccount} className="row" style={{ marginTop: 12 }}>
          <input type="hidden" name="store_id" value={id} />
          <input type="hidden" name="back" value={here} />
          <label>
            Brand
            <select name="brand_id" required>
              {brands?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Account number
            <input name="account_number" required />
          </label>
          <label>
            Notes
            <input name="notes" />
          </label>
          <div>
            <button>Add account</button>
          </div>
        </form>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Details</h2>
        <form action={saveStore} className="form">
          <input type="hidden" name="id" value={id} />
          <div className="row">
            <label>
              Name
              <input name="name" defaultValue={store.name} required />
            </label>
            <label>
              Contact
              <input name="contact_name" defaultValue={store.contact_name ?? ""} />
            </label>
            <label>
              Email
              <input name="email" type="email" defaultValue={store.email ?? ""} />
            </label>
            <label>
              Phone
              <input name="phone" defaultValue={store.phone ?? ""} />
            </label>
          </div>
          <label>
            Address
            <input name="address" defaultValue={store.address ?? ""} />
          </label>
          <label>
            Notes
            <textarea name="notes" defaultValue={store.notes ?? ""} />
          </label>
          <label className="check">
            <input type="checkbox" name="active" defaultChecked={store.active} /> Active
          </label>
          <div>
            <button>Save details</button>
          </div>
        </form>
      </div>
    </>
  );
}
