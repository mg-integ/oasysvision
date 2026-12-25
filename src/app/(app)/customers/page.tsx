import Link from "next/link";
import { CustomerFields } from "@/components/customer-fields";
import { Flash } from "@/components/flash";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { Empty, PageHead, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { pct } from "@/lib/money";
import { saveCustomer } from "../record-actions";

export const metadata = { title: "Customers" };

export default async function CustomersPage({ searchParams }: PageProps<"/customers">) {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: customers }, { data: markups }] = await Promise.all([
    supabase
      .from("customers")
      .select("id, company_name, contact_name, email, ship_to_state, payment_terms_days, resale_exempt")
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
        {customers?.length ? (
          <Table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Contact</th>
                <th>Ship-to</th>
                <th>Terms</th>
                <th className="num">Markup today</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => {
                const m = markups?.find((x) => x.customer_id === c.id);
                return (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/customers/${c.id}`}>{c.company_name}</Link>{" "}
                      {c.resale_exempt && <span className="badge warn">Tax exempt</span>}
                    </td>
                    <td>{[c.contact_name, c.email].filter(Boolean).join(" · ")}</td>
                    <td>{c.ship_to_state}</td>
                    <td>Net {c.payment_terms_days}</td>
                    <td className="num">{m ? pct(m.markup_pct) : <span className="badge bad">None</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <Empty>No customers yet.</Empty>
        )}
      </div>
    </>
  );
}
