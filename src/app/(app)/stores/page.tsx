import Link from "next/link";
import { Flash } from "@/components/flash";
import { Empty, PageHead } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { saveStore } from "../record-actions";

export const metadata = { title: "Stores" };

export default async function StoresPage({ searchParams }: PageProps<"/stores">) {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: stores }, { data: terms }, { data: balances }] = await Promise.all([
    supabase.from("stores").select("id, name, contact_name, email, phone, active").order("name"),
    supabase
      .from("store_payout_terms")
      .select("store_id, method, rate_pct::text, flat_amount::text, starts_on, ends_on")
      .lte("starts_on", today)
      .or(`ends_on.is.null,ends_on.gte.${today}`),
    supabase.from("v_store_balances").select("*"),
  ]);
  return (
    <>
      <PageHead title="Stores" sub="Partner stores, their brand accounts and how they are paid." />
      <Flash searchParams={searchParams} />
      <div className="card">
        {stores?.length ? (
          <table>
            <thead>
              <tr>
                <th>Store</th>
                <th>Contact</th>
                <th>Payout today</th>
                <th className="num">Due now</th>
                <th className="num">Not yet due</th>
              </tr>
            </thead>
            <tbody>
              {stores.map((s) => {
                const t = terms?.find((x) => x.store_id === s.id);
                const b = balances?.find((x) => x.store_id === s.id);
                return (
                  <tr key={s.id}>
                    <td>
                      <Link href={`/stores/${s.id}`}>{s.name}</Link> {!s.active && <span className="badge warn">Inactive</span>}
                    </td>
                    <td>{[s.contact_name, s.email, s.phone].filter(Boolean).join(" · ")}</td>
                    <td>
                      {t ? (
                        <>
                          {t.method === "flat_per_frame" ? money(t.flat_amount) : pct(t.rate_pct)} {label(t.method)}
                        </>
                      ) : (
                        <span className="badge bad">No terms</span>
                      )}
                    </td>
                    <td className="num">{money(b?.due_now)}</td>
                    <td className="num">{money(b?.not_yet_due)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <Empty>No stores yet.</Empty>
        )}
      </div>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Add a store</h2>
        <form action={saveStore} className="form">
          <div className="row">
            <label>
              Name
              <input name="name" required />
            </label>
            <label>
              Contact
              <input name="contact_name" />
            </label>
            <label>
              Email
              <input name="email" type="email" />
            </label>
            <label>
              Phone
              <input name="phone" />
            </label>
          </div>
          <label>
            Address
            <input name="address" />
          </label>
          <div>
            <button>Add store</button>
          </div>
        </form>
      </div>
    </>
  );
}
