import Link from "next/link";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { Modal } from "@/components/modal";
import { payoutText } from "@/components/terms";
import { PickList } from "@/components/pick-list";
import { SubmitButton } from "@/components/submit-button";
import { PageHead } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { money } from "@/lib/money";
import { saveStore } from "../record-actions";

export const metadata = { title: "Stores" };

export default async function StoresPage({ searchParams }: PageProps<"/stores">) {
  const canDelete = isAdmin(await requireInternal());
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
      <PageHead title="Stores" sub="Partner stores, their brand accounts and how they are paid.">
        <Modal trigger="Add store" title="Add a store">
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
              <SubmitButton>Add store</SubmitButton>
            </div>
          </form>
        </Modal>
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="card">
        <PickList
          kind="store"
          columns={[
            { label: "Store" },
            { label: "Contact" },
            { label: "Payout today" },
            { label: "Due now", num: true },
            { label: "Not yet due", num: true },
            { label: "Delete", act: true },
          ]}
          rows={(stores ?? []).map((s) => {
            const t = terms?.find((x) => x.store_id === s.id);
            const b = balances?.find((x) => x.store_id === s.id);
            const contact = [s.contact_name, s.email, s.phone].filter(Boolean).join(" · ");
            return {
              id: s.id,
              name: s.name,
              active: s.active,
              search: `${s.name} ${contact}`,
              cells: [
                <Link key="name" href={`/stores/${s.id}`}>
                  {s.name}
                </Link>,
                contact,
                t ? payoutText(t) : <span className="badge bad">No terms</span>,
                money(b?.due_now),
                money(b?.not_yet_due),
                canDelete && <DeleteButton iconOnly kind="store" id={s.id} name={`Store ${s.name}`} />,
              ],
            };
          })}
        />
      </div>
    </>
  );
}
