import { notFound } from "next/navigation";
import { ActiveButton } from "@/components/active-button";
import { CapsTable } from "@/components/caps-table";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { payoutText, TermDates } from "@/components/terms";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, Empty, PageHead, Stat, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { capPeriod, capUsage } from "@/lib/caps-data";
import { createClient } from "@/lib/supabase/server";
import { date, label } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { saveAccountRules, setStoreShare } from "../../flow-actions";
import { addBrandAccount, saveStore } from "../../record-actions";
import { ColumnRules } from "./column-rules";

export default async function StorePage({ params, searchParams }: PageProps<"/stores/[id]">) {
  const { id } = await params;
  const here = `/stores/${id}`;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: store }, { data: accounts }, { data: brands }, { data: payouts }, { data: recent }, { data: balance }] = await Promise.all(
    [
      supabase.from("stores").select("*").eq("id", id).single(),
      supabase
        .from("store_brand_accounts")
        .select("id, account_number, notes, brand_discount_pct::text, customer_discount_pct::text, po_columns, po_file_type, brands(name)")
        .eq("store_id", id),
      supabase.from("brands").select("id, name").eq("active", true).order("name"),
      supabase
        .from("store_payout_terms")
        .select("id, method, rate_pct::text, flat_amount::text, starts_on, ends_on, note")
        .eq("store_id", id)
        .order("starts_on", { ascending: false }),
      supabase
        .from("customer_pos")
        .select("source_headers")
        .eq("store_id", id)
        .not("source_headers", "is", null)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase.from("v_store_balances").select("*").eq("store_id", id).maybeSingle(),
    ],
  );
  if (!store) notFound();
  const today = todayISO();
  const [{ period, name }, caps] = await Promise.all([capPeriod(supabase, today), capUsage(supabase, today, { store_id: id })]);
  const current = (payouts ?? []).find((t) => t.starts_on <= today && (!t.ends_on || t.ends_on >= today)) ?? null;
  // Column names seen in this store's uploaded customer POs.
  const knownHeaders = [...new Set((recent ?? []).flatMap((r) => (r.source_headers as string[] | null) ?? []))];

  return (
    <>
      <PageHead
        back={{ href: "/stores", label: "Stores" }}
        title={store.name}
        status={!store.active && <Badge value="warn" text="Inactive" />}
      >
        <ActiveButton kind="store" id={id} active={store.active} here={here} />
        {canDelete && <DeleteButton kind="store" id={id} name={`Store ${store.name}`} after="/stores" />}
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="stats">
        <Stat k="Due now" v={money(balance?.due_now ?? "0")} href={`/store-payouts?store=${id}`} />
        <Stat k="Waiting on customer payment" v={money(balance?.not_yet_due ?? "0")} href={`/store-payouts?store=${id}`} />
        <Stat k="Paid to date" v={money(balance?.paid_to_date ?? "0")} />
      </div>

      <div className="card">
        <CardHead
          title="Profit share"
          note={
            <>
              The store&apos;s share of the profit on each order it places; Oasys keeps the rest. Paid once the customer pays. Orders keep
              the share in force on their PO date.
            </>
          }
        />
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
            <input
              name="share_pct"
              inputMode="decimal"
              defaultValue={current?.method === "profit_pct" ? Number(current.rate_pct).toString() : "50"}
              required
            />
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
            <SubmitButton>Save share</SubmitButton>
          </div>
        </form>
        {(payouts?.length ?? 0) > 1 && (
          <details>
            <summary>Earlier shares</summary>
            <ul>
              {payouts!.slice(1).map((t) => (
                <li key={t.id}>
                  {payoutText(t)} · <TermDates startsOn={t.starts_on} endsOn={t.ends_on} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {caps.length > 0 && (
        <div className="card">
          <CardHead title="Ordering caps" note={`Pieces per ${period} we may order through ${store.name}, per brand.`} />
          <CapsTable rows={caps} by="store" only here={here} name={name} />
        </div>
      )}

      <CardHead
        title={`Brands through ${store.name}`}
        note={
          <>
            For each brand: the discount the brand gives us, the discount we give the customer, and how the customer&apos;s PO file is
            changed before it goes to the brand. Account numbers only; brand account passwords are never stored here.
          </>
        }
      >
        <Modal secondary trigger="Add brand" title="Add a brand account">
          <form action={addBrandAccount} className="form">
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
            <div>
              <SubmitButton>Add brand</SubmitButton>
            </div>
          </form>
        </Modal>
      </CardHead>
      <div className="card stack">
        {accounts?.length ? (
          accounts.map((a) => {
            const brand = (a.brands as unknown as { name: string } | null)?.name ?? "";
            return (
              <details key={a.id} open={accounts.length === 1}>
                <summary>
                  {brand}
                  <span className="note">
                    We get {pct(a.brand_discount_pct)}, customer gets {pct(a.customer_discount_pct)} ·{" "}
                    {(a.po_columns as unknown[]).length ? `${(a.po_columns as unknown[]).length} columns sent` : "all columns sent"} ·{" "}
                    {a.account_number}
                  </span>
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
                      <input
                        name="brand_discount_pct"
                        inputMode="decimal"
                        defaultValue={Number(a.brand_discount_pct).toString()}
                        required
                      />
                    </label>
                    <label>
                      Discount we give the customer %
                      <input
                        name="customer_discount_pct"
                        inputMode="decimal"
                        defaultValue={Number(a.customer_discount_pct).toString()}
                        required
                      />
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
                    <SubmitButton>Save {brand} rules</SubmitButton>
                  </div>
                </form>
              </details>
            );
          })
        ) : (
          <Empty>No brands yet.</Empty>
        )}
      </div>

      <div className="card">
        <CardHead title="Details" />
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
          <div>
            <SubmitButton>Save details</SubmitButton>
          </div>
        </form>
      </div>
    </>
  );
}
