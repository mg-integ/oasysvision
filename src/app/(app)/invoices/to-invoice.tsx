import Link from "next/link";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { CardHead, Empty, Table, todayISO } from "@/components/ui";
import { date } from "@/lib/format";
import { money, sumMoney } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { createInvoice } from "../order-actions";

type Row = {
  id: string;
  received_on: string;
  shipped_on: string | null;
  brand_invoice_number: string;
  brand_po_id: string;
  our_po_number: string;
  brand: string;
  customer_po_id: string;
  customer_po_number: string;
  customer: string;
  quantity: number;
  amount: string;
};

/** Everything received that has no invoice yet, oldest first. */
export async function ToInvoice() {
  const supabase = await createClient();
  const { data } = await supabase.from("v_to_invoice").select("*").order("received_on").order("id");
  const rows = (data ?? []) as Row[];
  return (
    <div className="card">
      <CardHead title={rows.length ? `To invoice (${rows.length})` : "To invoice"} note="Received frames with no invoice yet.">
        {rows.length > 0 && <strong>{money(sumMoney(rows.map((r) => r.amount)))}</strong>}
      </CardHead>
      {rows.length ? (
        <Table>
          <thead>
            <tr>
              <th>Customer</th>
              <th>Customer PO</th>
              <th>Brand PO</th>
              <th>Received</th>
              <th className="num">Frames</th>
              <th className="num">Amount</th>
              <th aria-label="Create invoice" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.customer}</td>
                <td>
                  <Link href={`/orders/${r.customer_po_id}`}>{r.customer_po_number}</Link>
                </td>
                <td>
                  <Link href={`/brand-pos/${r.brand_po_id}`}>{r.our_po_number}</Link>
                  <div className="note">{r.brand}</div>
                </td>
                <td className="date">
                  <Link href={`/receivings/${r.id}`}>{date(r.received_on)}</Link>
                  <div className="note">Brand inv. {r.brand_invoice_number}</div>
                </td>
                <td className="num">{r.quantity}</td>
                <td className="num">{money(r.amount)}</td>
                <td className="num">
                  {r.shipped_on ? (
                    <Modal secondary icon="invoice" trigger="Create invoice" title={`Invoice ${r.customer} for PO ${r.customer_po_number}`}>
                      <form action={createInvoice} className="form">
                        <input type="hidden" name="receiving_id" value={r.id} />
                        <div className="row">
                          <label>
                            Invoice date
                            <input type="date" name="invoice_date" defaultValue={todayISO()} required />
                          </label>
                          <label>
                            Shipping billed $
                            <input name="shipping_amount" className="amt" inputMode="decimal" defaultValue="0.00" />
                          </label>
                        </div>
                        <label>
                          Notes on the invoice
                          <input name="notes" />
                        </label>
                        <div>
                          <SubmitButton>Issue invoice</SubmitButton>
                        </div>
                      </form>
                    </Modal>
                  ) : (
                    <Link href={`/receivings/${r.id}`}>Mark shipped first</Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Empty>Everything received is invoiced.</Empty>
      )}
    </div>
  );
}
