import { date } from "@/lib/format";
import { money, pct } from "@/lib/money";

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
export type Company = { company_name: string; address: string | null; phone: string | null; email: string | null; website: string | null; payment_instructions: string | null; logo_path: string };
export type BillTo = { company_name: string; billing_address: string | null; ship_to_address: string | null; ship_to_state: string };

export function InvoiceDocument({ inv, lines, company, billTo, notes }: { inv: InvoiceDoc; lines: InvoiceDocLine[]; company: Company | null; billTo: BillTo; notes?: string | null }) {
  return (
    <div className="invoice-doc">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 24 }}>
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={company?.logo_path ?? "/brand/oasys-vision-two-color.svg"} alt="Oasys Vision" style={{ width: 220 }} />
          <div className="note" style={{ whiteSpace: "pre-line", marginTop: 8 }}>
            {[company?.address, company?.phone, company?.email, company?.website].filter(Boolean).join("\n")}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <h1 style={{ color: "var(--blue)" }}>Invoice</h1>
          <div>
            <strong>{inv.invoice_number}</strong>
          </div>
          <div>Date {date(inv.invoice_date)}</div>
          <div>Due {date(inv.due_date)}</div>
          <div>Your PO {inv.customer_po_number}</div>
        </div>
      </div>
      <div className="grid2" style={{ marginBottom: 18 }}>
        <div>
          <div className="note">Bill to</div>
          <strong>{billTo.company_name}</strong>
          <div style={{ whiteSpace: "pre-line" }}>{billTo.billing_address}</div>
        </div>
        <div>
          <div className="note">Ship to</div>
          <div style={{ whiteSpace: "pre-line" }}>{billTo.ship_to_address}</div>
          <div>{billTo.ship_to_state}</div>
        </div>
      </div>
      <table>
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
          <tr>
            <td colSpan={5} className="num">
              Subtotal
            </td>
            <td className="num">{money(inv.subtotal)}</td>
          </tr>
          <tr>
            <td colSpan={5} className="num">
              Shipping
            </td>
            <td className="num">{money(inv.shipping_amount)}</td>
          </tr>
          <tr>
            <td colSpan={5} className="num">
              Sales tax {pct(inv.tax_rate_pct)}
            </td>
            <td className="num">{money(inv.tax_amount)}</td>
          </tr>
          <tr className="total">
            <td colSpan={5} className="num">
              Total
            </td>
            <td className="num">{money(inv.total)}</td>
          </tr>
          {inv.credited !== "0" && (
            <tr>
              <td colSpan={5} className="num">
                Credits
              </td>
              <td className="num">-{money(inv.credited)}</td>
            </tr>
          )}
          {inv.paid !== "0" && (
            <tr>
              <td colSpan={5} className="num">
                Paid
              </td>
              <td className="num">-{money(inv.paid)}</td>
            </tr>
          )}
          <tr className="total">
            <td colSpan={5} className="num">
              Balance due
            </td>
            <td className="num">{money(inv.balance)}</td>
          </tr>
        </tbody>
      </table>
      {notes && <p style={{ marginTop: 14 }}>{notes}</p>}
      {company?.payment_instructions && (
        <div style={{ marginTop: 18 }}>
          <div className="note">Payment instructions</div>
          <div style={{ whiteSpace: "pre-line" }}>{company.payment_instructions}</div>
        </div>
      )}
    </div>
  );
}
