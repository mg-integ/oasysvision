import { Flash } from "@/components/flash";
import { EndTermsForm, TermDates } from "@/components/terms";
import { Empty, PageHead } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { label } from "@/lib/format";
import { pct } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { addSplit, addTaxRate, saveCompany, setRole } from "../record-actions";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const profile = await requireInternal();
  const admin = isAdmin(profile);
  const supabase = await createClient();
  const [{ data: company }, { data: splits }, { data: rates }, { data: people }, { data: stores }] = await Promise.all([
    supabase.from("company_settings").select("*").maybeSingle(),
    supabase.from("partner_split_terms").select("id, owner_pct::text, partner_pct::text, starts_on, ends_on, note").order("starts_on", { ascending: false }),
    supabase.from("sales_tax_rates").select("id, state, rate_pct::text, starts_on, ends_on, note").order("state").order("starts_on", { ascending: false }),
    supabase.from("profiles").select("id, full_name, email, role").order("email"),
    supabase.from("stores").select("id, name").order("name"),
  ]);
  return (
    <>
      <PageHead title="Settings" sub={admin ? "Owner and partner settings." : "Only the owner or partner can change these."} />
      <Flash searchParams={searchParams} />

      <div className="grid2">
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Owner and partner split</h2>
          <p className="note">How Oasys Vision&apos;s share (profit after the store&apos;s payout) is split. Saved on each order line by its customer PO date.</p>
          {splits?.length ? (
            <table>
              <tbody>
                {splits.map((s) => (
                  <tr key={s.id}>
                    <td>
                      Owner <strong>{pct(s.owner_pct)}</strong> · Partner <strong>{pct(s.partner_pct)}</strong>
                      {s.note && <div className="note">{s.note}</div>}
                    </td>
                    <td>
                      <TermDates startsOn={s.starts_on} endsOn={s.ends_on} />
                      {admin && (
                        <div>
                          <EndTermsForm table="partner_split_terms" id={s.id} back="/settings" endsOn={s.ends_on} />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No split set.</Empty>
          )}
          {admin && (
            <form action={addSplit} className="row" style={{ marginTop: 12 }}>
              <label>
                Owner %
                <input name="owner_pct" inputMode="decimal" required />
              </label>
              <label>
                Partner %
                <input name="partner_pct" inputMode="decimal" required />
              </label>
              <label>
                Starts
                <input type="date" name="starts_on" required />
              </label>
              <div>
                <button>Add split</button>
              </div>
            </form>
          )}
        </div>

        <div className="card">
          <h2 style={{ marginTop: 0 }}>Sales tax rates</h2>
          <p className="note">The ship-to state&apos;s rate on the invoice date is saved on each invoice line. Sales tax is never profit.</p>
          {rates?.length ? (
            <table>
              <tbody>
                {rates.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.state}</strong> {pct(r.rate_pct)}
                      {r.note && <div className="note">{r.note}</div>}
                    </td>
                    <td>
                      <TermDates startsOn={r.starts_on} endsOn={r.ends_on} />
                      <div>
                        <EndTermsForm table="sales_tax_rates" id={r.id} back="/settings" endsOn={r.ends_on} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No tax rates.</Empty>
          )}
          <form action={addTaxRate} className="row" style={{ marginTop: 12 }}>
            <label>
              State
              <input name="state" maxLength={2} required />
            </label>
            <label>
              Rate %
              <input name="rate_pct" inputMode="decimal" required />
            </label>
            <label>
              Starts
              <input type="date" name="starts_on" required />
            </label>
            <div>
              <button>Add rate</button>
            </div>
          </form>
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Company details for invoices</h2>
        {company && (
          <form action={saveCompany} className="form">
            <input type="hidden" name="id" value={company.id} />
            <div className="row">
              <label>
                Company name
                <input name="company_name" defaultValue={company.company_name} disabled={!admin} />
              </label>
              <label>
                Phone
                <input name="phone" defaultValue={company.phone ?? ""} disabled={!admin} />
              </label>
              <label>
                Email
                <input name="email" defaultValue={company.email ?? ""} disabled={!admin} />
              </label>
              <label>
                Website
                <input name="website" defaultValue={company.website ?? ""} disabled={!admin} />
              </label>
            </div>
            <label>
              Address
              <textarea name="address" defaultValue={company.address ?? ""} disabled={!admin} />
            </label>
            <label>
              Payment instructions
              <textarea name="payment_instructions" defaultValue={company.payment_instructions ?? ""} disabled={!admin} />
            </label>
            {admin && (
              <div>
                <button>Save company details</button>
              </div>
            )}
          </form>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>People</h2>
        <p className="note">
          New logins have no access until given a role. Store viewers see only their own store&apos;s cost, payout and payment status;
          their screens open in stage 3.
        </p>
        <table>
          <thead>
            <tr>
              <th>Person</th>
              <th>Role</th>
            </tr>
          </thead>
          <tbody>
            {people?.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.full_name}
                  <div className="note">{p.email}</div>
                </td>
                <td>
                  {admin ? (
                    <form action={setRole} className="row">
                      <input type="hidden" name="id" value={p.id} />
                      <select name="role" defaultValue={p.role}>
                        {["pending", "owner", "partner", "staff", "store_viewer"].map((r) => (
                          <option key={r} value={r}>
                            {label(r)}
                          </option>
                        ))}
                      </select>
                      <select name="store_id" defaultValue="">
                        <option value="">(store, for store viewers)</option>
                        {stores?.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <button className="small">Save</button>
                    </form>
                  ) : (
                    label(p.role)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
