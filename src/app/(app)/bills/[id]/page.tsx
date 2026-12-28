import Link from "next/link";
import { notFound } from "next/navigation";
import { BillFields } from "@/components/bill-fields";
import { Flash } from "@/components/flash";
import { dueText, PayBill } from "@/components/pay-bill";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, PageHead, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { billStart, type BillDue, type BillStart } from "@/lib/bills";
import { loadDocument } from "@/lib/documents";
import { date } from "@/lib/format";
import { parseInvoice, type InvoiceBill } from "@/lib/invoice-parse";
import { money } from "@/lib/money";
import { unpayBills, updateBill } from "../../bill-actions";

export const metadata = { title: "Bill" };

type Shipment = {
  id: string;
  received_on: string;
  document_id: string | null;
  brand_pos: { id: string; our_po_number: string } | null;
};

export default async function BillPage({ params, searchParams }: PageProps<"/bills/[id]">) {
  const { id } = await params;
  const here = `/bills/${id}`;
  const supabase = await createClient();
  const [{ data: bill }, { data: duesRaw }, { data: shipmentsRaw }] = await Promise.all([
    supabase
      .from("brand_bills")
      .select("id, invoice_number, invoice_date, terms, amount::text, amount_printed, stores(name), brands(name, payment_terms)")
      .eq("id", id)
      .maybeSingle(),
    supabase.from("v_bill_dues").select("*").eq("brand_bill_id", id).order("part"),
    supabase
      .from("receivings")
      .select("id, received_on, document_id, brand_pos(id, our_po_number)")
      .eq("brand_bill_id", id)
      .order("received_on"),
  ]);
  if (!bill) notFound();
  const store = (bill.stores as unknown as { name: string }).name;
  const brand = bill.brands as unknown as { name: string; payment_terms: string | null };
  const dues = (duesRaw ?? []) as BillDue[];
  const shipments = (shipmentsRaw ?? []) as unknown as Shipment[];
  const open = dues.filter((d) => !d.paid_on);
  const documentId = shipments.find((s) => s.document_id)?.document_id ?? null;

  let start: BillStart = {
    invoiceDate: bill.invoice_date,
    terms: bill.terms ?? "",
    dates: open.flatMap((d) => d.due_date ?? []),
    total: bill.amount_printed ? bill.amount : "",
  };
  let note = "";
  // Without a due date, look at the uploaded invoice (bills received before terms were read) and suggest its terms.
  if (open.some((d) => !d.due_date)) {
    let read: InvoiceBill | null = null;
    const doc = documentId ? await loadDocument(supabase, documentId) : null;
    if (doc) read = await parseInvoice(doc.data, doc.file_name, {}).then((p) => p.bill, () => null);
    const found = billStart(
      { invoiceDate: read?.invoiceDate ?? bill.invoice_date, terms: read?.terms ?? bill.terms, dueDate: read?.dueDate ?? null, total: read?.total ?? null },
      brand.payment_terms,
    );
    start = { ...found, total: start.total || found.total };
    note = found.dates.length ? "Suggested from the invoice or the brand's usual terms. Check and save." : "Enter the terms or a due date.";
  }

  return (
    <>
      <PageHead
        back={{ href: "/bills", label: "Upcoming bills" }}
        title={`${brand.name} invoice${bill.invoice_number ? ` ${bill.invoice_number}` : ""}`}
        status={!open.length && <Badge value="paid" />}
        sub={
          <>
            On {store}&apos;s account · dated {date(bill.invoice_date)}
            {documentId && (
              <>
                {" · "}
                <a href={`/documents/${documentId}`}>Open the invoice</a>
              </>
            )}
          </>
        }
      />
      <Flash searchParams={searchParams} />
      <div className="card">
        <CardHead
          title={`${money(bill.amount)} in total`}
          note={bill.amount_printed ? "The total on the invoice." : "Worked out from the items received; enter the invoice's total below if it differs."}
        />
        <Table>
          <thead>
            <tr>
              <th>Due</th>
              <th>Status</th>
              <th>Reference</th>
              <th className="num">Amount</th>
              <th aria-label="Change" />
            </tr>
          </thead>
          <tbody>
            {dues.map((d) => (
              <tr key={d.id}>
                <td>{d.due_date ? date(d.due_date) : "Not set"}</td>
                <td>
                  {d.paid_on ? (
                    <Badge value="paid" text={`Paid ${date(d.paid_on)}`} />
                  ) : (
                    <Badge
                      value={d.days_left === null ? "warn" : d.days_left < 0 ? "bad" : "issued"}
                      text={d.days_left === null ? "No due date" : dueText(d.days_left)}
                    />
                  )}
                </td>
                <td>{d.reference}</td>
                <td className="num">{money(d.amount)}</td>
                <td className="act">
                  {d.paid_on ? (
                    <form action={unpayBills}>
                      <input type="hidden" name="due" value={d.id} />
                      <input type="hidden" name="back" value={here} />
                      <SubmitButton className="secondary small">Mark unpaid</SubmitButton>
                    </form>
                  ) : (
                    <PayBill due={d} back={here} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <div className="card">
        <CardHead title="Terms and total" note={note || "Payments already marked paid stay as they are; the rest is split evenly over the due dates."} />
        <form action={updateBill} className="form" key={JSON.stringify(start)}>
          <input type="hidden" name="id" value={id} />
          <BillFields start={start} paidParts={dues.length - open.length} />
          <div>
            <SubmitButton>Save bill</SubmitButton>
          </div>
        </form>
      </div>
      <div className="card">
        <CardHead title="Received on this invoice" />
        <ul className="po-list">
          {shipments.map((s) => (
            <li key={s.id}>
              <Link href={`/receivings/${s.id}`}>Shipment of {date(s.received_on)}</Link>
              {s.brand_pos && (
                <>
                  {" · "}
                  <Link href={`/brand-pos/${s.brand_pos.id}`}>{s.brand_pos.our_po_number}</Link>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
