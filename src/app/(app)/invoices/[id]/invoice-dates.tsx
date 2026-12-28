"use client";

import { useRef } from "react";

/** The two dates of an invoice. Moving the invoice date moves the due date with it, so the terms stay the same. */
export function InvoiceDates({ invoiceDate, dueDate }: { invoiceDate: string; dueDate: string }) {
  const due = useRef<HTMLInputElement>(null);
  // The last full date in the box. While one is half typed the box is empty.
  const from = useRef(invoiceDate);
  const move = (next: string) => {
    if (!next) return;
    const days = Date.parse(next) - Date.parse(from.current);
    if (due.current?.value) due.current.value = new Date(Date.parse(due.current.value) + days).toISOString().slice(0, 10);
    from.current = next;
  };
  return (
    <>
      <label>
        Invoice date
        <input
          type="date"
          name="invoice_date"
          defaultValue={invoiceDate}
          onFocus={(e) => {
            if (e.target.value) from.current = e.target.value;
          }}
          onChange={(e) => move(e.target.value)}
          required
        />
      </label>
      <label>
        Payment due
        <input ref={due} type="date" name="due_date" defaultValue={dueDate} required />
      </label>
    </>
  );
}
