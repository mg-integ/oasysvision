"use client";

import { useState } from "react";
import type { BillStart } from "@/lib/bills";
import { dueDates, parseTerms } from "@/lib/terms";

/** Invoice date, terms, due dates and total. The due dates follow the terms and can still be changed by hand. */
export function BillFields({ start, paidParts = 0 }: { start: BillStart; paidParts?: number }) {
  const [invoiceDate, setInvoiceDate] = useState(start.invoiceDate);
  const [terms, setTerms] = useState(start.terms);
  const [dates, setDates] = useState(start.dates.length ? start.dates : [""]);
  const parsed = parseTerms(terms);

  function follow(date: string, text: string) {
    const next = dueDates(date, parseTerms(text)).slice(paidParts);
    if (next.length) setDates(next);
    else if (dates.length > 1) setDates([""]);
  }

  return (
    <div className="form">
      <div className="row">
        <label>
          Invoice date
          <input
            type="date"
            name="invoice_date"
            value={invoiceDate}
            onChange={(e) => {
              setInvoiceDate(e.target.value);
              follow(e.target.value, terms);
            }}
            required
          />
        </label>
        <label>
          Terms
          <input
            name="bill_terms"
            value={terms}
            placeholder="Net 30, 60, 90"
            onChange={(e) => {
              setTerms(e.target.value);
              follow(invoiceDate, e.target.value);
            }}
          />
          {terms && !parsed && <span className="note">Not recognized; set the due date.</span>}
        </label>
        <label>
          Invoice total $
          <input name="bill_total" className="amt" inputMode="decimal" defaultValue={start.total} placeholder="From items" />
        </label>
      </div>
      <div className="row">
        {dates.map((d, i) => (
          <label key={i}>
            {dates.length > 1 ? `Due date ${i + 1} of ${dates.length}` : "Due date"}
            <input type="date" name="due_date" value={d} onChange={(e) => setDates(dates.map((x, j) => (j === i ? e.target.value : x)))} />
          </label>
        ))}
      </div>
    </div>
  );
}
