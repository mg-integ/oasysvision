import { Flash } from "@/components/flash";
import { EndTermsForm, TermDates } from "@/components/terms";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { CardHead, Empty, PageHead, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { emailFields, invoiceEmail, standardEmail } from "@/lib/email";
import { label } from "@/lib/format";
import { mailFrom, mailReady } from "@/lib/mailer";
import { pct } from "@/lib/money";
import { formatStateCaps } from "@/lib/pay";
import { stripeReady } from "@/lib/stripe";
import { createClient } from "@/lib/supabase/server";
import { addSplit, saveCompany, saveInvoiceEmail, saveOnlinePayments, setRole } from "../record-actions";

export const metadata = { title: "Settings" };

// Made up, for the preview of the invoice email.
const sampleInvoice = {
  invoice_number: "OV-INV-1234", invoice_date: "2027-01-04", due_date: "2027-02-03", customer: "Your customer", customer_po_number: "56789",
  subtotal: "1250.00", shipping_amount: "0.00", tax_rate_pct: "0", tax_amount: "0.00", total: "1250.00", paid: "0.00", credited: "0.00",
  balance: "1250.00",
};

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const profile = await requireInternal();
  const admin = isAdmin(profile);
  const supabase = await createClient();
  const [{ data: company }, { data: splits }, { data: people }, { data: stores }] = await Promise.all([
    supabase.from("company_settings").select("*").maybeSingle(),
    supabase
      .from("partner_split_terms")
      .select("id, owner_pct::text, partner_pct::text, starts_on, ends_on, note")
      .order("starts_on", { ascending: false }),
    supabase.from("profiles").select("id, full_name, email, role").order("email"),
    supabase.from("stores").select("id, name").order("name"),
  ]);
  const preview = invoiceEmail(sampleInvoice, company, {
    payUrl: company?.online_payments_enabled && stripeReady() ? "#" : null,
    logoUrl: "/brand/oasys-vision-two-color-600px.png",
  });
  return (
    <>
      <PageHead title="Settings" sub={admin ? "Owner and partner settings." : "Only the owner or partner can change these."} />
      <Flash searchParams={searchParams} />

        <div className="card">
          <CardHead
            title="Owner and partner split"
            note={
              <>
                How Oasys Vision&apos;s share (profit after the store&apos;s payout) is split. Saved on each order line by its customer PO
                date.
              </>
            }
          >
            {admin && (
              <Modal secondary trigger="Add split" title="Add a split">
                <form action={addSplit} className="form">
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
                    <SubmitButton>Add split</SubmitButton>
                  </div>
                </form>
              </Modal>
            )}
          </CardHead>
          {splits?.length ? (
            <Table>
              <tbody>
                {splits.map((s) => (
                  <tr key={s.id}>
                    <td>
                      Owner <strong>{pct(s.owner_pct)}</strong> · Partner <strong>{pct(s.partner_pct)}</strong>
                      {s.note && <div className="note">{s.note}</div>}
                    </td>
                    <td>
                      <TermDates startsOn={s.starts_on} endsOn={s.ends_on} />
                    </td>
                    <td className="num">
                      {admin && <EndTermsForm table="partner_split_terms" id={s.id} back="/settings" endsOn={s.ends_on} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No split set.</Empty>
          )}
        </div>

      <div className="card">
        <CardHead title="Company details" note="Invoices show the name, address, email and payment instructions." />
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
                <SubmitButton>Save company details</SubmitButton>
              </div>
            )}
          </form>
        )}
      </div>

      <div className="card">
        <CardHead
          title="Emailing invoices"
          note={
            mailReady()
              ? `Invoices go out from ${mailFrom()} with the PDF attached. Replies come back there.`
              : "The office mailbox isn't connected yet, so nothing is emailed."
          }
        />
        {company && (
          <form action={saveInvoiceEmail} className="form">
            <input type="hidden" name="id" value={company.id} />
            <label className="check">
              <input type="checkbox" name="auto_email_invoices" defaultChecked={company.auto_email_invoices} disabled={!admin} />
              Email each invoice to the customer as soon as it&apos;s issued
            </label>
            <label>
              Subject
              <input name="subject" maxLength={200} defaultValue={company.invoice_email_subject ?? standardEmail.subject} disabled={!admin} />
            </label>
            <label>
              Message
              <textarea name="message" rows={5} maxLength={4000} defaultValue={company.invoice_email_message ?? standardEmail.message} disabled={!admin} />
            </label>
            <label>
              Closing
              <textarea name="closing" rows={5} maxLength={4000} defaultValue={company.invoice_email_closing ?? standardEmail.closing} disabled={!admin} />
            </label>
            <p className="note">
              These are filled in for each invoice: {emailFields.join(", ")}. The total and due date are always added, and
              a pay button while online payments are on. Empty a box to go back to the standard wording.
            </p>
            <div className="actions">
              {admin && <SubmitButton>Save</SubmitButton>}
              <Modal secondary icon="mail" trigger="Preview saved email" title={`Subject: ${preview.subject}`}>
                <iframe className="email-preview" title="Invoice email" sandbox="" srcDoc={preview.html} />
              </Modal>
            </div>
          </form>
        )}
      </div>

      <div className="card">
        <CardHead
          title="Online payments"
          note={
            <>
              Customers pay from a link on the invoice: by bank account with no fee, or by credit card with the card fee added to
              their total. {stripeReady() ? "Stripe is connected." : "Stripe isn't connected yet, so customers can't pay online."}
            </>
          }
        />
        {company && (
          <form action={saveOnlinePayments} className="form">
            <input type="hidden" name="id" value={company.id} />
            <label className="check">
              <input type="checkbox" name="online_payments_enabled" defaultChecked={company.online_payments_enabled} disabled={!admin} />
              Let customers pay invoices online
            </label>
            <div className="row">
              <label>
                Our state
                <input name="home_state" maxLength={2} placeholder="NY" defaultValue={company.home_state ?? ""} disabled={!admin} />
              </label>
              <label>
                Stripe&apos;s card rate %
                <input name="card_cost_pct" inputMode="decimal" defaultValue={company.card_cost_pct} disabled={!admin} />
              </label>
              <label>
                Plus, per payment $
                <input name="card_cost_fixed" inputMode="decimal" defaultValue={company.card_cost_fixed} disabled={!admin} />
              </label>
              <label className="wide">
                States that limit the fee (most allowed, in %)
                <input name="card_fee_state_caps" defaultValue={formatStateCaps(company.card_fee_state_caps)} disabled={!admin} />
              </label>
            </div>
            <p className="note">
              The fee is never more than Stripe charges you, 3%, or the state&apos;s limit. 0 means the state doesn&apos;t allow a fee.
            </p>
            <label className="check">
              <input type="checkbox" name="cards_without_fee" defaultChecked={company.cards_without_fee} disabled={!admin} />
              Also take cards that can&apos;t be charged the fee (debit, prepaid, and states set to 0). You pay the cost of those.
            </label>
            {admin && (
              <div>
                <SubmitButton>Save online payments</SubmitButton>
              </div>
            )}
          </form>
        )}
      </div>

      <div className="card">
        <CardHead
          title="People"
          note={
            <>
              New logins have no access until given a role. Store viewers see only their own store&apos;s cost, payout and payment status;
              their screens open in stage 3.
            </>
          }
        />
        <Table>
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
                    <form action={setRole} className="row" style={{ flexWrap: "nowrap" }}>
                      <input type="hidden" name="id" value={p.id} />
                      <select name="role" aria-label="Role" defaultValue={p.role}>
                        {["pending", "owner", "partner", "staff", "store_viewer"].map((r) => (
                          <option key={r} value={r}>
                            {label(r)}
                          </option>
                        ))}
                      </select>
                      <select name="store_id" aria-label="Store" defaultValue="">
                        <option value="">(store, for store viewers)</option>
                        {stores?.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <SubmitButton className="secondary">Save</SubmitButton>
                    </form>
                  ) : (
                    label(p.role)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </>
  );
}
