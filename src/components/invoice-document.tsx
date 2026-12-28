import { date } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { Table } from "./ui";

// The customer's copy. It never shows cost, profit, store names or payouts, and lines carry only the unit price.

export type InvoiceDoc = {
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  customer: string;
  customer_po_number: string;
  subtotal: string;
  shipping_amount: string;
  tax_rate_pct: string;
  tax_amount: string;
  total: string;
  paid: string;
  credited: string;
  balance: string;
};
export type InvoiceDocLine = {
  id: string;
  line_no: number;
  description: string;
  upc: string | null;
  quantity: number;
  unit_price: string;
};
export type Company = {
  company_name: string;
  address: string | null;
  email: string | null;
  payment_instructions: string | null;
  logo_path: string;
};
export type BillTo = { company_name: string; billing_address: string | null };

export const isNonZero = (amount: string) => /[1-9]/.test(amount);

/** The lines above the amount due, and what that amount is called. */
export function invoiceSums(inv: InvoiceDoc, lines: InvoiceDocLine[]) {
  const sums: [string, string][] = [
    ["Total frames", String(lines.reduce((n, l) => n + l.quantity, 0))],
    ["Subtotal", money(inv.subtotal)],
    ["Shipping", money(inv.shipping_amount)],
  ];
  // No invoice is taxed now; this keeps older ones that were adding up.
  if (isNonZero(inv.tax_amount)) sums.push([`Sales tax ${pct(inv.tax_rate_pct)}`, money(inv.tax_amount)]);
  const credited = isNonZero(inv.credited);
  const paid = isNonZero(inv.paid);
  // The total and the balance are the same number until something is credited or paid.
  if (credited || paid) sums.push(["Total", money(inv.total)]);
  if (credited) sums.push(["Credits", `-${money(inv.credited)}`]);
  if (paid) sums.push(["Paid", `-${money(inv.paid)}`]);
  return { sums, due: isNonZero(inv.balance) ? (credited || paid ? "Balance due" : "Total due") : "Paid in full" };
}

export function InvoiceDocument({
  inv,
  lines,
  company,
  billTo,
  notes,
  payUrl,
}: {
  inv: InvoiceDoc;
  lines: InvoiceDocLine[];
  company: Company | null;
  billTo: BillTo;
  notes?: string | null;
  /** The customer's online payment page. Shown while money is owed. */
  payUrl?: string | null;
}) {
  const { sums, due } = invoiceSums(inv, lines);
  const owed = isNonZero(inv.balance);
  return (
    <div className="invoice-doc">
      <div className="doc-top">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="doc-logo" src={company?.logo_path ?? "/brand/oasys-vision-two-color.svg"} alt="Oasys Vision" />
          <div className="note pre">{[company?.address, company?.email].filter(Boolean).join("\n")}</div>
        </div>
        <div className="doc-no">
          <div className="n">Invoice</div>
          <strong>{inv.invoice_number}</strong>
        </div>
      </div>
      <div className="doc-meta">
        <div>
          <div className="note">Bill to</div>
          <strong>{billTo.company_name}</strong>
          <div className="pre">{billTo.billing_address}</div>
        </div>
        <div>
          <div className="note">Your PO number</div>
          <strong>{inv.customer_po_number}</strong>
        </div>
        <div>
          <div className="note">Invoice date</div>
          <div>{date(inv.invoice_date)}</div>
          <div className="note second">Payment due</div>
          <strong>{date(inv.due_date)}</strong>
        </div>
      </div>
      <Table>
        <thead>
          <tr>
            <th>#</th>
            <th>Item</th>
            <th>UPC</th>
            <th className="num">Qty</th>
            <th className="num">Unit price</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td>{l.line_no}</td>
              <td>{l.description}</td>
              <td className="code">{l.upc}</td>
              <td className="num">{l.quantity}</td>
              <td className="num">{money(l.unit_price)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <dl className="dl doc-sum">
        {sums.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
        <div className="due">
          <dt>{due}</dt>
          <dd>{money(inv.balance)}</dd>
        </div>
      </dl>
      {notes && <p className="doc-notes pre">{notes}</p>}
      {owed && payUrl && (
        <div className="doc-foot">
          <div className="note">Pay online by bank account (no fee) or credit card (card fee may apply)</div>
          <a className="pay-link" href={payUrl}>
            {payUrl}
          </a>
        </div>
      )}
      {owed && company?.payment_instructions && (
        <div className="doc-foot">
          <div className="note">Payment instructions</div>
          <div className="pre">{company.payment_instructions}</div>
        </div>
      )}
    </div>
  );
}
