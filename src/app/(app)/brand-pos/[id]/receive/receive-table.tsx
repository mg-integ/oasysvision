"use client";

// Check off what arrived: scan a UPC or brand code, tick lines by hand, or select all. Each line can be tied to a
// line of the brand invoice, which fills in its quantity and prices; the app remembers the brand's codes.

import { SubmitButton } from "@/components/submit-button";
import { Table } from "@/components/ui";
import { useMemo, useRef, useState } from "react";
import { codeKey } from "@/lib/codes";

export type ReceiveLine = {
  id: string;
  frame: string;
  upc: string | null;
  open: number;
  tokens: string[]; // compare keys
  expected: string | null; // the customer's expected price, from their PO
  match: number | null; // invoice item index
  flags: {
    ourCost: string;
    invoiceNet: string | null;
    costDiffers: boolean;
    beforeProfit: string;
    expectedDiffers: boolean;
    customerPrice: string;
  } | null;
};

export type ReceiveItem = {
  codes: string[];
  description: string;
  quantity: number;
  price: string;
  discountPct: string | null;
  netAmount: string | null;
  backordered: number | null;
};

type Row = { checked: boolean; qty: number; price: string; net: string; bo: boolean; item: number | null };

function fromItem(line: ReceiveLine, item: ReceiveItem | undefined, idx: number | null): Row {
  if (!item) return { checked: false, qty: line.open, price: "", net: "", bo: false, item: null };
  const qty = Math.min(item.quantity, line.open);
  return {
    checked: true,
    qty,
    price: item.price,
    // The printed net is for the invoice's quantity; it only fits when we take all of it.
    net: qty === item.quantity ? (item.netAmount ?? "") : "",
    bo: (item.backordered ?? 0) > 0,
    item: idx,
  };
}

/** A new quantity. The invoice's printed net only fits its own quantity, so it goes when that changes; a net typed
 *  by hand stays. */
function withQty(row: Row, qty: number, item: ReceiveItem | null): Row {
  const printed = (n: number) => (item && n === item.quantity ? (item.netAmount ?? "") : "");
  return { ...row, qty, net: row.net === printed(row.qty) ? printed(qty) : row.net };
}

export function ReceiveTable({ lines, items }: { lines: ReceiveLine[]; items: ReceiveItem[] }) {
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, fromItem(l, l.match === null ? undefined : items[l.match], l.match)])),
  );
  const [scan, setScan] = useState("");
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  const set = (id: string, patch: Partial<Row>) => setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));
  const used = useMemo(
    () =>
      new Set(
        Object.values(rows)
          .map((r) => r.item)
          .filter((i) => i !== null),
      ),
    [rows],
  );
  const unmatched = items.map((it, i) => ({ it, i })).filter(({ i }) => !used.has(i));

  function onScan(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const key = codeKey(scan);
    if (!key) return;
    const line =
      lines.find((l) => l.tokens.includes(key) && (!rows[l.id].checked || rows[l.id].qty < l.open)) ??
      lines.find((l) => l.tokens.includes(key));
    if (!line) {
      setScanMsg(`${scan} is not on this PO.`);
    } else {
      const r = rows[line.id];
      const qty = r.checked ? Math.min(r.qty + 1, line.open) : 1;
      set(line.id, { ...withQty(r, qty, r.item === null ? null : items[r.item]), checked: true });
      setScanMsg(`${line.frame}: ${qty} of ${line.open}.`);
    }
    setScan("");
    scanRef.current?.focus();
  }

  const allChecked = lines.every((l) => rows[l.id].checked);
  const count = lines.filter((l) => rows[l.id].checked).reduce((n, l) => n + rows[l.id].qty, 0);

  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 16 }}>
        <label className="wide">
          Scan a UPC or brand code, then Enter
          <input
            ref={scanRef}
            value={scan}
            onChange={(e) => setScan(e.target.value)}
            onKeyDown={onScan}
            autoFocus
            placeholder="Scan here"
          />
        </label>
      </div>
      <div className="bulk">
        <label className="check">
          <input
            type="checkbox"
            checked={allChecked}
            ref={(el) => {
              if (el) el.indeterminate = !allChecked && lines.some((l) => rows[l.id].checked);
            }}
            onChange={() =>
              setRows((rs) =>
                Object.fromEntries(
                  lines.map((l) => [
                    l.id,
                    allChecked
                      ? { ...rs[l.id], checked: false }
                      : { ...rs[l.id], checked: true, qty: rs[l.id].checked ? rs[l.id].qty : l.open },
                  ]),
                ),
              )
            }
          />
          Select all
        </label>
        <span className="note" role="status">
          {scanMsg && `${scanMsg} `}
          {count} frame{count === 1 ? "" : "s"} checked off.
        </span>
        <SubmitButton>Mark checked items shipped</SubmitButton>
      </div>

      <Table>
        <thead>
          <tr>
            <th aria-label="Arrived" />
            <th>Frame</th>
            <th className="num">Open</th>
            <th>Brand invoice line</th>
            <th>Arrived</th>
            <th>Price per frame</th>
            <th>Net for these</th>
            <th>Rest on back order</th>
            <th>Checks</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const r = rows[l.id];
            const item = r.item === null ? null : items[r.item];
            return (
              <tr key={l.id} className={r.checked ? "" : "muted"}>
                <td>
                  <input
                    type="checkbox"
                    name="line"
                    value={l.id}
                    checked={r.checked}
                    onChange={(e) => set(l.id, { checked: e.target.checked })}
                    aria-label={`Received ${l.frame}`}
                  />
                </td>
                <td>
                  {l.frame}
                  {l.upc && <div className="note">{l.upc}</div>}
                </td>
                <td className="num">{l.open}</td>
                <td>
                  <select
                    aria-label={`Brand invoice line for ${l.frame}`}
                    style={{ width: 200 }}
                    value={r.item ?? ""}
                    onChange={(e) => {
                      const idx = e.target.value === "" ? null : Number(e.target.value);
                      setRows((rs) => {
                        const next = { ...rs };
                        // One invoice line belongs to one PO line.
                        if (idx !== null) for (const k of Object.keys(next)) if (next[k].item === idx) next[k] = { ...next[k], item: null };
                        next[l.id] = idx === null ? { ...rs[l.id], item: null } : fromItem(l, items[idx], idx);
                        return next;
                      });
                    }}
                  >
                    <option value="">None</option>
                    {items.map((it, i) => (
                      <option key={i} value={i}>
                        {it.codes.join(" / ") || it.description} · {it.quantity} × {it.price}
                      </option>
                    ))}
                  </select>
                  {item && (
                    <div className="note">
                      {item.description}
                      {item.discountPct ? ` · ${item.discountPct}% off` : ""}
                    </div>
                  )}
                  <input type="hidden" name={`codes_${l.id}`} value={JSON.stringify(item?.codes ?? [])} />
                </td>
                <td>
                  <input
                    type="number"
                    aria-label={`Arrived, ${l.frame}`}
                    name={`qty_${l.id}`}
                    min={0}
                    max={l.open}
                    value={r.qty}
                    onChange={(e) => set(l.id, withQty(r, Number(e.target.value), item))}
                    className="qty"
                  />
                </td>
                <td>
                  <input
                    aria-label={`Price per frame, ${l.frame}`}
                    name={`price_${l.id}`}
                    inputMode="decimal"
                    value={r.price}
                    onChange={(e) => set(l.id, { price: e.target.value })}
                    style={{ width: 96 }}
                    placeholder="0.00"
                  />
                </td>
                <td>
                  <input
                    aria-label={`Net amount, ${l.frame}`}
                    name={`net_${l.id}`}
                    inputMode="decimal"
                    value={r.net}
                    onChange={(e) => set(l.id, { net: e.target.value })}
                    style={{ width: 96 }}
                    placeholder="optional"
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    name={`bo_${l.id}`}
                    checked={r.bo}
                    onChange={(e) => set(l.id, { bo: e.target.checked })}
                    aria-label={`Rest of ${l.frame} on back order`}
                  />
                </td>
                <td className="note">
                  {l.flags ? (
                    <>
                      {l.flags.costDiffers && (
                        <div className="warn">
                          Brand charged {l.flags.invoiceNet} each; our usual discount gives {l.flags.ourCost}. The invoice amount is used.
                        </div>
                      )}
                      {l.flags.expectedDiffers && (
                        <div className="warn">
                          Customer expects {l.expected}, we get {l.flags.beforeProfit} before profit.
                        </div>
                      )}
                      <div>Bills at {l.flags.customerPrice} each</div>
                    </>
                  ) : (
                    l.expected && <div>Customer expects {l.expected}</div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {unmatched.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <h3>Invoice lines not tied to this PO yet</h3>
          <p className="note">Pick them in the Brand invoice line column. The app remembers the codes for next time.</p>
          <ul>
            {unmatched.map(({ it, i }) => (
              <li key={i}>
                {it.codes.join(" / ")} {it.description} · {it.quantity} × {it.price}
                {it.netAmount ? `, net ${it.netAmount}` : ""}
                {it.backordered ? ` · ${it.backordered} on back order` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
