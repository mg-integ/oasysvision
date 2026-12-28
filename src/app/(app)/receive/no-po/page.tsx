import { BillFields } from "@/components/bill-fields";
import { Flash } from "@/components/flash";
import { CardHead, PageHead, todayISO } from "@/components/ui";
import { ReceiveTable } from "@/app/(app)/brand-pos/[id]/receive/receive-table";
import { billStart } from "@/lib/bills";
import { loadDocument } from "@/lib/documents";
import { parseInvoice, type ParsedInvoice } from "@/lib/invoice-parse";
import { createClient } from "@/lib/supabase/server";
import { receiveAndShip } from "../../flow-actions";

export const metadata = { title: "Receive without a PO" };

type Account = { id: string; account_number: string | null; stores: { name: string } | null; brands: { name: string } | null };

/** A brand invoice for frames that are on none of our POs: everything on it goes to Triage. */
export default async function ReceiveWithoutPoPage({ searchParams }: PageProps<"/receive/no-po">) {
  const sp = await searchParams;
  const docId = typeof sp.doc === "string" ? sp.doc : null;
  const supabase = await createClient();
  const { data } = await supabase.from("store_brand_accounts").select("id, account_number, stores(name), brands(name)").eq("active", true);
  const accounts = ((data ?? []) as unknown as Account[])
    .map((a) => ({ id: a.id, name: `${a.brands?.name} through ${a.stores?.name}${a.account_number ? ` (${a.account_number})` : ""}` }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const doc = docId ? await loadDocument(supabase, docId) : null;
  let invoice: ParsedInvoice | null = null;
  let parseError: string | null = null;
  if (doc) {
    try {
      invoice = await parseInvoice(doc.data, doc.file_name, {});
    } catch (e) {
      parseError = e instanceof Error ? e.message : String(e);
    }
  }
  const bill = billStart(invoice?.bill ?? null, null);

  return (
    <>
      <PageHead
        back={{ href: `/receive${docId ? `?doc=${docId}` : ""}`, label: "Receive a brand invoice" }}
        title="Receive without a PO"
        sub="Everything you scan goes to Triage, where you label it and choose who to bill."
      />
      <Flash searchParams={searchParams} />
      <form action={receiveAndShip}>
        {doc && <input type="hidden" name="document_id" value={doc.id} />}
        <div className="card row">
          <label className="wide">
            Brand and store
            <select name="account_id" required defaultValue="">
              <option value="" disabled>
                Choose
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Brand invoice number{doc && " (optional)"}
            <input name="brand_invoice_number" defaultValue={invoice?.invoiceNumber ?? ""} required={!doc} />
          </label>
          <label>
            Received on
            <input type="date" name="received_on" defaultValue={todayISO()} required />
          </label>
        </div>
        {parseError && <p className="warn">The file could not be read: {parseError}. Scan the items and enter prices by hand.</p>}
        <div className="card">
          <CardHead title="Payment terms" note={`What is owed on this invoice and when. It goes on Upcoming bills. ${bill.note}`} />
          <BillFields start={bill} />
        </div>
        <ReceiveTable lines={[]} items={invoice?.items ?? []} />
      </form>
    </>
  );
}
