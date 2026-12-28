"use client";

// Check off what arrived: scan a UPC or brand code, tick lines by hand, or select all. Each line can be tied to a
// line of the brand invoice, which fills in its quantity and prices; the app remembers the brand's codes.
// What isn't on the PO goes in a second list, for Triage.

import { Icon } from "@/components/icons";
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

/** Something that arrived but isn't on the PO. It goes to Triage. */
type Extra = {
  key: string;
  code: string;
  codes: string[];
  description: string;
  qty: number;
  price: string;
  net: string;
  item: number | null;
};

/** The invoice line's own words; empty when all it has is its codes, so a real name can be typed. */
const itemName = (it: ReceiveItem) => (codeKey(it.description) === codeKey(it.codes.join(" ")) ? "" : it.description);

export function ReceiveTable({ lines, items }: { lines: ReceiveLine[]; items: ReceiveItem[] }) {
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, fromItem(l, l.match === null ? undefined : items[l.match], l.match)])),
  );
  const [scan, setScan] = useState("");
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [over, setOver] = useState<{ line: ReceiveLine; code: string } | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  const set = (id: string, patch: Partial<Row>) => setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));
  const used = useMemo(() => new Set([...Object.values(rows), ...extras].map((r) => r.item).filter((i) => i !== null)), [rows, extras]);
  const unmatched = items.map((it, i) => ({ it, i })).filter(({ i }) => !used.has(i));

  const setExtra = (key: string, patch: Partial<Extra>) => setExtras((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  /** A new quantity for something going to Triage; the invoice's printed net goes with the invoice's quantity only. */
  function extraQty(x: Extra, qty: number): Extra {
    const item = x.item === null ? null : items[x.item];
    const printed = (n: number) => (item && n === item.quantity ? (item.netAmount ?? "") : "");
    return { ...x, qty, net: x.net === printed(x.qty) ? printed(qty) : x.net };
  }

  /** An invoice line that isn't on the PO, with all its frames. */
  const fromInvoice = (i: number): Extra => ({
    key: `item-${i}`,
    code: "",
    codes: items[i].codes,
    description: itemName(items[i]),
    qty: items[i].quantity,
    price: items[i].price,
    net: items[i].netAmount ?? "",
    item: i,
  });

  /** One more of a scanned code that isn't on the PO. */
  function addScanned(code: string, key: string, from?: { description: string; price: string }) {
    const had = extras.find((x) => codeKey(x.code) === key || x.codes.some((c) => codeKey(c) === key));
    if (had) {
      setExtras((xs) => xs.map((x) => (x.key === had.key ? extraQty(x, x.qty + 1) : x)));
      return had.qty + 1;
    }
    const line = from ? undefined : unmatched.find(({ it }) => it.codes.some((c) => codeKey(c) === key));
    const start: Extra = line
      ? extraQty({ ...fromInvoice(line.i), code }, 1)
      : {
          key: `scan-${key}`,
          code,
          codes: [],
          description: from?.description ?? "",
          qty: 1,
          price: from?.price ?? "",
          net: "",
          item: null,
        };
    setExtras((xs) => [...xs, start]);
    return 1;
  }

  function onScan(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const key = codeKey(scan);
    if (!key) return;
    const line =
      lines.find((l) => l.tokens.includes(key) && (!rows[l.id].checked || rows[l.id].qty < l.open)) ??
      lines.find((l) => l.tokens.includes(key));
    setOver(null);
    if (!line) {
      const n = addScanned(scan.trim(), key);
      setScanMsg(`${scan.trim()} ${lines.length ? "is not on this PO. In Triage" : "in Triage"}: ${n}.`);
    } else if (rows[line.id].checked && rows[line.id].qty >= line.open) {
      setScanMsg(`${line.frame}: all ${line.open} already checked off.`);
      setOver({ line, code: scan.trim() });
    } else {
      const r = rows[line.id];
      const qty = r.checked ? Math.min(r.qty + 1, line.open) : 1;
      set(line.id, { ...withQty(r, qty, r.item === null ? null : items[r.item]), checked: true });
      setScanMsg(`${line.frame}: ${qty} of ${line.open}.`);
    }
    setScan("");
    scanRef.current?.focus();
  }

  const allChecked = lines.length > 0 && lines.every((l) => rows[l.id].checked);
  const count = lines.filter((l) => rows[l.id].checked).reduce((n, l) => n + rows[l.id].qty, 0);

  const extraCount = extras.reduce((n, x) => n + x.qty, 0);
  const submitLabel = !extraCount
    ? "Mark checked items shipped"
    : count
      ? `Mark ${count} shipped, put ${extraCount} in Triage`
      : `Put ${extraCount} in Triage`;

  return (
    <div className="card">
      <input type="hidden" name="extras" value={JSON.stringify(extras)} />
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
        {lines.length > 0 && (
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
        )}
        <span className="note" role="status">
          {scanMsg && `${scanMsg} `}
          {lines.length > 0 && `${count} frame${count === 1 ? "" : "s"} checked off.`}
          {extraCount > 0 && ` ${extraCount} for Triage.`}
        </span>
        <SubmitButton disabled={!count && !extraCount}>{submitLabel}</SubmitButton>
        {over && (
          <button
            type="button"
            className="secondary small"
            onClick={() => {
              const n = addScanned(over.code, codeKey(over.code), { description: over.line.frame, price: rows[over.line.id].price });
              setScanMsg(`${over.line.frame}: ${n} extra in Triage.`);
              setOver(null);
              scanRef.current?.focus();
            }}
          >
            It&apos;s one more than ordered: put it in Triage
          </button>
        )}
      </div>

      {lines.length > 0 && (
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
                        // Tied to the PO after all, so it isn't for Triage.
                        setExtras((xs) => xs.filter((x) => idx === null || x.item !== idx));
                        setRows((rs) => {
                          const next = { ...rs };
                          // One invoice line belongs to one PO line.
                          if (idx !== null)
                            for (const k of Object.keys(next)) if (next[k].item === idx) next[k] = { ...next[k], item: null };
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
                    {item &&
                      item.quantity > l.open &&
                      !extras.some((x) => x.key === `over-${l.id}` || l.tokens.includes(codeKey(x.code))) && (
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() =>
                            setExtras((xs) => [
                              ...xs,
                              {
                                key: `over-${l.id}`,
                                code: l.upc ?? "",
                                codes: item.codes,
                                description: l.frame,
                                qty: item.quantity - l.open,
                                price: item.price,
                                net: "",
                                item: null,
                              },
                            ])
                          }
                        >
                          Invoiced {item.quantity}: put {item.quantity - l.open} in Triage
                        </button>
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
      )}
      {unmatched.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <div className="card-head">
            <div>
              <h3>{lines.length ? "Invoice lines not tied to this PO yet" : "Invoice lines"}</h3>
              <p className="note">
                {lines.length
                  ? "On the PO? Pick it in the Brand invoice line column; the app remembers the codes. Not on the PO? Put it in Triage."
                  : "Put what arrived in Triage, or scan it."}
              </p>
            </div>
            {unmatched.length > 1 && (
              <div className="actions">
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => setExtras((xs) => [...xs, ...unmatched.map(({ i }) => fromInvoice(i))])}
                >
                  Put all {unmatched.length} in Triage
                </button>
              </div>
            )}
          </div>
          <Table>
            <tbody>
              {unmatched.map(({ it, i }) => (
                <tr key={i}>
                  <td>
                    {it.codes.join(" / ")} {it.description}
                    {it.backordered ? <div className="note">{it.backordered} on back order</div> : null}
                  </td>
                  <td className="num">
                    {it.quantity} × {it.price}
                    {it.netAmount ? `, net ${it.netAmount}` : ""}
                  </td>
                  <td className="act">
                    <button type="button" className="secondary small" onClick={() => setExtras((xs) => [...xs, fromInvoice(i)])}>
                      Put in Triage
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {extras.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <h3>Going to Triage</h3>
          <p className="note">Not on the PO. In Triage you label them and choose who to bill.</p>
          <Table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Arrived</th>
                <th>Price per frame</th>
                <th>Net for these</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {extras.map((x) => (
                <tr key={x.key}>
                  <td>
                    <input
                      className="line-note"
                      aria-label={`Name of ${x.code || x.description}`}
                      value={x.description}
                      placeholder="Name it now or in Triage"
                      onChange={(e) => setExtra(x.key, { description: e.target.value })}
                    />
                    <div className="note">{x.code || x.codes.join(" / ")}</div>
                  </td>
                  <td>
                    <input
                      type="number"
                      className="qty"
                      min={1}
                      required
                      aria-label={`Arrived, ${x.description || x.code}`}
                      value={x.qty || ""}
                      onChange={(e) => {
                        const qty = Number(e.target.value);
                        setExtras((xs) => xs.map((y) => (y.key === x.key ? extraQty(y, qty) : y)));
                      }}
                    />
                  </td>
                  <td>
                    <input
                      inputMode="decimal"
                      style={{ width: 96 }}
                      placeholder="0.00"
                      aria-label={`Price per frame, ${x.description || x.code}`}
                      value={x.price}
                      onChange={(e) => setExtra(x.key, { price: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      inputMode="decimal"
                      style={{ width: 96 }}
                      placeholder="optional"
                      aria-label={`Net amount, ${x.description || x.code}`}
                      value={x.net}
                      onChange={(e) => setExtra(x.key, { net: e.target.value })}
                    />
                  </td>
                  <td className="act">
                    <button
                      type="button"
                      className="ghost"
                      aria-label={`Remove ${x.description || x.code || x.codes[0]}`}
                      onClick={() => setExtras((xs) => xs.filter((y) => y.key !== x.key))}
                    >
                      <Icon name="close" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </div>
  );
}
