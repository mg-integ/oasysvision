import Link from "next/link";
import { Fragment } from "react";
import { CustomerFields } from "@/components/customer-fields";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { Modal } from "@/components/modal";
import { PickList } from "@/components/pick-list";
import { SubmitButton } from "@/components/submit-button";
import { PageHead } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { pct } from "@/lib/money";
import { saveCustomer } from "../record-actions";

export const metadata = { title: "Customers" };

export default async function CustomersPage({ searchParams }: PageProps<"/customers">) {
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: customers }, { data: markups }] = await Promise.all([
    supabase
      .from("customers")
      .select("id, company_name, contact_name, email, ship_to_state, payment_terms_days, resale_exempt, active")
      .order("company_name"),
    supabase
      .from("customer_markup_terms")
      .select("customer_id, markup_pct::text")
      .lte("starts_on", today)
      .or(`ends_on.is.null,ends_on.gte.${today}`),
  ]);
  return (
    <>
      <PageHead title="Customers" sub="Companies we sell frames to, and their dated markup.">
        <Modal trigger="Add customer" title="Add a customer">
          <form action={saveCustomer} className="form">
            <CustomerFields />
            <div>
              <SubmitButton>Add customer</SubmitButton>
            </div>
          </form>
        </Modal>
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="card">
        <PickList
          kind="customer"
          columns={[
            { label: "Customer" },
            { label: "Contact" },
            { label: "Ship-to" },
            { label: "Terms" },
            { label: "Markup today", num: true },
            { label: "Delete", act: true },
          ]}
          rows={(customers ?? []).map((c) => {
            const m = markups?.find((x) => x.customer_id === c.id);
            const contact = [c.contact_name, c.email].filter(Boolean).join(" · ");
            return {
              id: c.id,
              name: c.company_name,
              active: c.active,
              search: `${c.company_name} ${contact}`,
              cells: [
                <Fragment key="name">
                  <Link href={`/customers/${c.id}`}>{c.company_name}</Link>{" "}
                  {c.resale_exempt && <span className="badge warn">Tax exempt</span>}
                </Fragment>,
                contact,
                c.ship_to_state,
                `Net ${c.payment_terms_days}`,
                m ? pct(m.markup_pct) : <span className="badge bad">None</span>,
                canDelete && <DeleteButton iconOnly kind="customer" id={c.id} name={`Customer ${c.company_name}`} />,
              ],
            };
          })}
        />
      </div>
    </>
  );
}
