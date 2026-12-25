"use client";

// Tick invoices, fill in the details above them, and create the shipment. One shipment goes to one customer, so
// ticking an invoice switches off the other customers' until it is unticked.

import Link from "next/link";
import { useState } from "react";
import { MethodPicker, type ShippingMethod } from "@/components/method-picker";
import { SubmitButton } from "@/components/submit-button";
import { CardHead, Table } from "@/components/ui";
import { date } from "@/lib/format";
import { money } from "@/lib/money";
import { createShipment } from "../shipment-actions";

export type InvoiceToShip = {
  id: string;
  invoice_number: string;
  invoice_date: string;
  customer_id: string;
  customer: string;
  customer_po_id: string;
  customer_po_number: string;
  ship_to_address: string | null;
  ship_to_state: string;
  total: string;
  quantity: number;
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const shipTo = (i: InvoiceToShip) => i.ship_to_address ?? i.ship_to_state;

export function NewShipment({
  invoices,
  methods,
  preselect,
  today,
}: {
  invoices: InvoiceToShip[];
  methods: ShippingMethod[];
  preselect: string | null;
  today: string;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(preselect ? [preselect] : []));
  const [shippedOn, setShippedOn] = useState(today);
  const [tracking, setTracking] = useState("");
  const [notes, setNotes] = useState("");
  // Read from the current list, so an invoice shipped or deleted elsewhere drops out of the selection.
  const selected = invoices.filter((i) => ticked.has(i.id));
  const customer = selected[0]?.customer_id ?? null;
  const frames = selected.reduce((n, i) => n + i.quantity, 0);
  const addresses = new Set(selected.map((i) => shipTo(i).replace(/\s+/g, " ").trim().toLowerCase()));
  const groups = [...new Set(invoices.map((i) => i.customer_id))].map((id) => invoices.filter((i) => i.customer_id === id));

  function toggle(ids: string[], on: boolean) {
    setTicked((s) => {
      const next = new Set(s);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  return (
    <form action={createShipment}>
      <div className="card form ship-form">
        <div className="row">
          <MethodPicker methods={methods} />
          <label>
            Tracking number
            <input name="tracking_number" value={tracking} onChange={(e) => setTracking(e.target.value)} />
          </label>
          <label>
            Ship date
            <input type="date" name="shipped_on" value={shippedOn} onChange={(e) => setShippedOn(e.target.value)} required />
          </label>
          <label>
            Notes
            <input name="notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </div>
        <div className="form-foot">
          <SubmitButton disabled={selected.length === 0}>Create shipment</SubmitButton>
          <span className="note" role="status">
            {selected.length
              ? `${count(selected.length, "invoice")} for ${selected[0].customer}, ${count(frames, "frame")}`
              : "Tick one or more invoices for the same customer."}
          </span>
          {addresses.size > 1 && <span className="note warn">These invoices have different ship-to addresses.</span>}
        </div>
      </div>

      {groups.map((group) => {
        const ids = group.map((i) => i.id);
        const n = ids.filter((id) => ticked.has(id)).length;
        const off = customer !== null && customer !== group[0].customer_id;
        return (
          <div className="card" key={group[0].customer_id}>
            <CardHead title={group[0].customer} />
            <Table>
              <thead>
                <tr>
                  <th className="tick">
                    <input
                      type="checkbox"
                      aria-label={`Select all invoices for ${group[0].customer}`}
                      checked={n === ids.length}
                      disabled={off}
                      ref={(el) => {
                        if (el) el.indeterminate = n > 0 && n < ids.length;
                      }}
                      onChange={(e) => toggle(ids, e.target.checked)}
                    />
                  </th>
                  <th>Invoice</th>
                  <th>Customer PO</th>
                  <th>Date</th>
                  <th>Ship to</th>
                  <th className="num">Frames</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {group.map((i) => (
                  <tr key={i.id} className={ticked.has(i.id) ? "picked" : off ? "off" : undefined}>
                    <td className="tick">
                      <input
                        type="checkbox"
                        name="invoice"
                        value={i.id}
                        aria-label={`Select ${i.invoice_number}`}
                        checked={ticked.has(i.id)}
                        disabled={off}
                        onChange={(e) => toggle([i.id], e.target.checked)}
                      />
                    </td>
                    <td>
                      <Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link>
                    </td>
                    <td>
                      <Link href={`/orders/${i.customer_po_id}`}>{i.customer_po_number}</Link>
                    </td>
                    <td className="date">{date(i.invoice_date)}</td>
                    <td>{shipTo(i)}</td>
                    <td className="num">{i.quantity}</td>
                    <td className="num">{money(i.total)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        );
      })}
    </form>
  );
}
