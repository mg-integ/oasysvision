import Link from "next/link";
import { notFound } from "next/navigation";
import { ActiveButton } from "@/components/active-button";
import { CustomerFields } from "@/components/customer-fields";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { EndTermsForm, TermDates } from "@/components/terms";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, Empty, InvoiceBadge, PageHead, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { addMarkup, saveCustomer } from "../../record-actions";

export default async function CustomerPage({ params, searchParams }: PageProps<"/customers/[id]">) {
  const { id } = await params;
  const here = `/customers/${id}`;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: c }, { data: markups }, { data: invoices }] = await Promise.all([
    supabase.from("customers").select("*").eq("id", id).single(),
    supabase
      .from("customer_markup_terms")
      .select("id, markup_pct::text, starts_on, ends_on, note")
      .eq("customer_id", id)
      .order("starts_on", { ascending: false }),
    supabase.from("v_invoices").select("*").eq("customer_id", id).order("invoice_date", { ascending: false }),
  ]);
  if (!c) notFound();
  return (
    <>
      <PageHead
        back={{ href: "/customers", label: "Customers" }}
        title={c.company_name}
        sub={`Net ${c.payment_terms_days} · ship-to ${c.ship_to_state ?? "not set"}`}
        status={!c.active && <Badge value="warn" text="Inactive" />}
      >
        <ActiveButton kind="customer" id={id} active={c.active} here={here} />
        {canDelete && <DeleteButton kind="customer" id={id} name={`Customer ${c.company_name}`} after="/customers" />}
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="grid2">
        <div className="card">
          <CardHead
            title="Markup"
            note="Customer price = brand list cost + markup. The markup in force on the customer PO date is saved on the order."
          >
            <Modal secondary trigger="Add markup" title="Add a markup">
              <form action={addMarkup} className="form">
                <input type="hidden" name="customer_id" value={id} />
                <input type="hidden" name="back" value={here} />
                <label>
                  Markup %
                  <input name="markup_pct" inputMode="decimal" required />
                </label>
                <label>
                  Starts
                  <input type="date" name="starts_on" required />
                </label>
                <label>
                  Ends
                  <input type="date" name="ends_on" />
                </label>
                <div>
                  <SubmitButton>Add markup</SubmitButton>
                </div>
              </form>
            </Modal>
          </CardHead>
          {markups?.length ? (
            <Table>
              <tbody>
                {markups.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <strong>{pct(m.markup_pct)}</strong>
                      {m.note && <div className="note">{m.note}</div>}
                    </td>
                    <td>
                      <TermDates startsOn={m.starts_on} endsOn={m.ends_on} />
                    </td>
                    <td className="num">
                      <EndTermsForm table="customer_markup_terms" id={m.id} back={here} endsOn={m.ends_on} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No markup yet. Orders can&apos;t be entered for this customer until one is added.</Empty>
          )}
        </div>
        <div className="card">
          <CardHead title="Invoices" />
          {invoices?.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Date</th>
                  <th>Status</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link>
                    </td>
                    <td>{date(i.invoice_date)}</td>
                    <td>
                      <InvoiceBadge status={i.status} emailedAt={i.emailed_at} />
                    </td>
                    <td className="num">{money(i.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No invoices yet.</Empty>
          )}
        </div>
      </div>
      <div className="card">
        <CardHead title="Details" />
        <form action={saveCustomer} className="form">
          <input type="hidden" name="id" value={id} />
          <CustomerFields c={c} />
          <label>
            Notes
            <textarea name="notes" defaultValue={c.notes ?? ""} />
          </label>
          <div>
            <SubmitButton>Save customer</SubmitButton>
          </div>
        </form>
      </div>
    </>
  );
}
