import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { TermDates } from "@/components/terms";
import { Empty, PageHead, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date, label } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { saveAccountRules, setStoreShare } from "../../flow-actions";
import { addBrandAccount, saveStore } from "../../record-actions";
import { ColumnRules } from "./column-rules";

export default async function StorePage({ params, searchParams }: PageProps<"/stores/[id]">) {
  const { id } = await params;
  const here = `/stores/${id}`;
  const supabase = await createClient();
  const [{ data: store }, { data: accounts }, { data: brands }, { data: payouts }, { data: recent }, { data: balance }] =
    await Promise.all([
      supabase.from("stores").select("*").eq("id", id).single(),
      supabase
        .from("store_brand_accounts")
        .select("id, account_number, notes, brand_discount_pct::text, customer_discount_pct::text, po_columns, po_file_type, brands(name)")
        .eq("store_id", id),
      supabase.from("brands").select("id, name").order("name"),
      supabase
        .from("store_payout_terms")
        .select("id, method, rate_pct::text, flat_amount::text, starts_on, ends_on, note")
        .eq("store_id", id)
        .order("starts_on", { ascending: false }),
      supabase.from("customer_pos").select("source_headers").eq("store_id", id).not("source_headers", "is", null).order("created_at", { ascending: false }).limit(20),
      supabase.from("v_store_balances").select("*").eq("store_id", id).maybeSingle(),
    ]);
  if (!store) notFound();
  const today = todayISO();
  const current = (payouts ?? []).find((t) => t.starts_on <= today && (!t.ends_on || t.ends_on >= today)) ?? null;
  // Column names seen in this store's uploaded customer POs.
  const knownHeaders = [...new Set((recent ?? []).flatMap((r) => (r.source_headers as string[] | null) ?? []))];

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

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Profit share</h2>
        <p className="note">
          The store&apos;s share of the profit on each order it places; Oasys keeps the rest. Paid once the customer pays. Orders keep
          the share in force on their PO date.
        </p>
        {current?.method === "profit_pct" ? (
          <p>
            Now: <strong>{pct(current.rate_pct)}</strong> to {store.name}, since {date(current.starts_on)}.
          </p>
        ) : current ? (
          <p className="warn">Now: {label(current.method)} (older terms). Set a profit share below to switch.</p>
        ) : (
          <p className="warn">No profit share yet. Orders can&apos;t use this store until one is set.</p>
        )}
        <form action={setStoreShare} className="row">
          <input type="hidden" name="store_id" value={id} />
          <label>
            Store&apos;s share of the profit %
            <input name="share_pct" inputMode="decimal" defaultValue={current?.method === "profit_pct" ? Number(current.rate_pct).toString() : "50"} required />
          </label>
          <label>
            From
            <input type="date" name="starts_on" defaultValue={todayISO()} required />
          </label>
          <label>
            Note
            <input name="note" />
          </label>
          <div>
            <button>Save share</button>
          </div>
        </form>
        {(payouts?.length ?? 0) > 1 && (
          <details>
            <summary>Earlier shares</summary>
            <ul>
              {payouts!.slice(1).map((t) => (
                <li key={t.id}>
                  {t.method === "flat_per_frame" ? money(t.flat_amount) : pct(t.rate_pct)} {label(t.method)} ·{" "}
                  <TermDates startsOn={t.starts_on} endsOn={t.ends_on} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <h2>Brands through {store.name}</h2>
      <p className="note">
        For each brand: the discount the brand gives us, the discount we give the customer, and how the customer&apos;s PO file is changed
        before it goes to the brand. Account numbers only; brand account passwords are never stored here.
      </p>
      {accounts?.length ? (
        accounts.map((a) => {
          const brand = (a.brands as unknown as { name: string } | null)?.name ?? "";
          return (
            <details key={a.id} className="card" open={accounts.length === 1}>
              <summary>
                <strong>{brand}</strong> · account {a.account_number} · we get {pct(a.brand_discount_pct)} off, customer gets{" "}
                {pct(a.customer_discount_pct)} off · {(a.po_columns as unknown[]).length ? `${(a.po_columns as unknown[]).length} columns sent` : "all columns sent"}
              </summary>
              <form action={saveAccountRules} className="form">
                <input type="hidden" name="id" value={a.id} />
                <input type="hidden" name="back" value={here} />
                <div className="row">
                  <label>
                    Account number
                    <input name="account_number" defaultValue={a.account_number} required />
                  </label>
                  <label>
                    Discount we get from {brand} %
                    <input name="brand_discount_pct" inputMode="decimal" defaultValue={Number(a.brand_discount_pct).toString()} required />
                  </label>
                  <label>
                    Discount we give the customer %
                    <input name="customer_discount_pct" inputMode="decimal" defaultValue={Number(a.customer_discount_pct).toString()} required />
                  </label>
                  <label>
                    File for {brand}
                    <select name="po_file_type" defaultValue={a.po_file_type}>
                      <option value="xlsx">Excel (.xlsx)</option>
                      <option value="csv">CSV</option>
                    </select>
                  </label>
                </div>
                <h3>Columns in the file for {brand}</h3>
                <ColumnRules name="po_columns" saved={a.po_columns as { from: string; to: string }[]} known={knownHeaders} />
                <div>
                  <button>Save {brand} rules</button>
                </div>
              </form>
            </details>
          );
        })
      ) : (
        <Empty>No brands yet.</Empty>
      )}
      <form action={addBrandAccount} className="row card">
        <input type="hidden" name="store_id" value={id} />
        <input type="hidden" name="back" value={here} />
        <label>
          Add a brand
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
        <div>
          <button>Add brand</button>
        </div>
      </form>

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
