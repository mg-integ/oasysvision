import { date } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { Table } from "./ui";

// The customer's copy. It never shows cost, profit, store names or payouts.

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
  line_subtotal: string;
};
export type Company = {
  company_name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  payment_instructions: string | null;
  logo_path: string;
};
export type BillTo = { company_name: string; billing_address: string | null; ship_to_address: string | null; ship_to_state: string };

export function InvoiceDocument({
  inv,
  lines,
  company,
  billTo,
  notes,
}: {
  inv: InvoiceDoc;
  lines: InvoiceDocLine[];
  company: Company | null;
  billTo: BillTo;
  notes?: string | null;
}) {
  const sums: [string, string][] = [
    ["Subtotal", money(inv.subtotal)],
    ["Shipping", money(inv.shipping_amount)],
    [`Sales tax ${pct(inv.tax_rate_pct)}`, money(inv.tax_amount)],
    ["Total", money(inv.total)],
  ];
  if (inv.credited !== "0") sums.push(["Credits", `-${money(inv.credited)}`]);
  if (inv.paid !== "0") sums.push(["Paid", `-${money(inv.paid)}`]);
  return (
    <div className="invoice-doc">
      <div className="doc-top">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="doc-logo" src={company?.logo_path ?? "/brand/oasys-vision-two-color.svg"} alt="Oasys Vision" />
          <div className="note pre">{[company?.address, company?.phone, company?.email, company?.website].filter(Boolean).join("\n")}</div>
        </div>
        <div className="doc-no">
          <div className="note">Invoice</div>
          <div className="n">{inv.invoice_number}</div>
        </div>
      </div>
      <div className="doc-meta">
        <div>
          <div className="note">Bill to</div>
          <strong>{billTo.company_name}</strong>
          <div className="pre">{billTo.billing_address}</div>
        </div>
        <div>
          <div className="note">Ship to</div>
          <div className="pre">{billTo.ship_to_address}</div>
          <div>{billTo.ship_to_state}</div>
        </div>
        <div>
          <div className="note">Your PO</div>
          <strong>{inv.customer_po_number}</strong>
        </div>
        <div>
          <div className="note">Dated</div>
          {date(inv.invoice_date)}
          <div className="note" style={{ marginTop: 8 }}>
            Due
          </div>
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
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td>{l.line_no}</td>
              <td>{l.description}</td>
              <td>{l.upc}</td>
              <td className="num">{l.quantity}</td>
              <td className="num">{money(l.unit_price)}</td>
              <td className="num">{money(l.line_subtotal)}</td>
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
          <dt>Balance due</dt>
          <dd>{money(inv.balance)}</dd>
        </div>
      </dl>
      {notes && <p style={{ marginTop: 20 }}>{notes}</p>}
      {company?.payment_instructions && (
        <div className="doc-foot">
          <div className="note">Payment instructions</div>
          <div className="pre">{company.payment_instructions}</div>
        </div>
      )}
    </div>
  );
}
