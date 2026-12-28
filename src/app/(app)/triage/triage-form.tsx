"use client";

// The open items in triage: name them, label them, choose who to bill. Changing the label or the customer on a
// ticked item changes it on every ticked item.

import Link from "next/link";
import { Fragment, useId, useRef, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { CardHead, Table } from "@/components/ui";
import { countOf } from "@/lib/bulk";
import { money } from "@/lib/money";
import { updateTriage } from "./actions";

export type TriageLine = {
  id: string;
  triage_po_id: string;
  description: string;
  upc: string | null;
  codes: string[];
  quantity: number;
  list_cost: string | null;
  net_amount: string | null;
  label: string | null;
  customer_id: string | null;
  bills_at: string | null;
};

export type TriagePo = {
  id: string;
  number: string;
  /** Brand, store, invoice and the PO it came with. */
  about: string;
  document_id: string | null;
  lines: TriageLine[];
};

type Fields = Record<"description" | "upc" | "quantity" | "list_cost" | "net_amount" | "label" | "customer_id", string>;

const LABELS = ["Not ordered", "Extra piece", "Substitute", "Wrong item", "Return to brand", "Keep for stock"];
const ITEMS = ["item", "items"] as const;

/** "100.0000" -> "100.00"; keeps more places only when they mean something. */
const plain = (v: string | null) => (v ?? "").replace(/(\.\d\d\d*?)0+$/, "$1");

const saved = (l: TriageLine): Fields => ({
  description: l.description,
  upc: l.upc ?? "",
  quantity: String(l.quantity),
  list_cost: plain(l.list_cost),
  net_amount: plain(l.net_amount),
  label: l.label ?? "",
  customer_id: l.customer_id ?? "",
});

export function TriageForm({
  pos,
  customers,
  usedLabels,
  canDelete,
  today,
}: {
  pos: TriagePo[];
  customers: { id: string; name: string }[];
  usedLabels: string[];
  canDelete: boolean;
  today: string;
}) {
  const lines = pos.flatMap((p) => p.lines);
  const [edits, setEdits] = useState<Record<string, Partial<Fields>>>({});
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [splitting, setSplitting] = useState<TriageLine | null>(null);
  const bill = useRef<HTMLDialogElement>(null);
  const remove = useRef<HTMLDialogElement>(null);
  const split = useRef<HTMLDialogElement>(null);
  const listId = useId();

  const now = (l: TriageLine): Fields => ({ ...saved(l), ...edits[l.id] });
  const isChanged = (l: TriageLine) => {
    const was = saved(l);
    return Object.entries(edits[l.id] ?? {}).some(([k, v]) => v !== was[k as keyof Fields]);
  };
  const changed = lines.filter(isChanged).map((l) => ({ id: l.id, ...now(l) }));
  const picked = lines.filter((l) => ticked.has(l.id));
  const names = (id: string) => customers.find((c) => c.id === id)?.name ?? "";
  const noCustomer = picked.filter((l) => !now(l).customer_id);
  const noPrice = picked.filter((l) => !now(l).list_cost.trim());
  const billTo = [...new Set(picked.map((l) => names(now(l).customer_id)).filter(Boolean))];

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

  function edit(l: TriageLine, field: keyof Fields, value: string) {
    const together = (field === "label" || field === "customer_id") && ticked.has(l.id) ? picked.map((p) => p.id) : [l.id];
    setEdits((e) => ({ ...e, ...Object.fromEntries(together.map((id) => [id, { ...e[id], [field]: value }])) }));
  }

  function selectAll(ids: string[], label: string) {
    const n = ids.filter((id) => ticked.has(id)).length;
    return (
      <input
        type="checkbox"
        aria-label={label}
        checked={n > 0 && n === ids.length}
        ref={(el) => {
          if (el) el.indeterminate = n > 0 && n < ids.length;
        }}
        onChange={(e) => toggle(ids, e.target.checked)}
      />
    );
  }

  const text = (l: TriageLine, field: keyof Fields, label: string, props: React.ComponentProps<"input"> = {}) => (
    <input aria-label={`${label}, ${l.description}`} value={now(l)[field]} onChange={(e) => edit(l, field, e.target.value)} {...props} />
  );

  return (
    <form action={updateTriage} className="card">
      <input type="hidden" name="changed" value={JSON.stringify(changed)} />
      <datalist id={listId}>
        {[...new Set([...usedLabels, ...LABELS])].map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <CardHead title={`Open (${lines.length})`} note="Tick several to give them the same label or customer at once.">
        <SubmitButton name="intent" value="save" disabled={!changed.length}>
          Save
        </SubmitButton>
      </CardHead>
      <div className="bulk" role="group" aria-label="Change the selected items">
        <label className="check">
          {selectAll(
            lines.map((l) => l.id),
            "Select all items",
          )}
          <span role="status">{picked.length ? `${countOf(picked.length, ITEMS)} selected` : "Select all, or tick items"}</span>
        </label>
        <button type="button" className="small" disabled={!picked.length} onClick={() => bill.current?.showModal()}>
          Bill to customer
        </button>
        <SubmitButton className="secondary small" name="intent" value="close" disabled={!picked.length}>
          Close without billing
        </SubmitButton>
        {canDelete && (
          <button type="button" className="secondary small danger" disabled={!picked.length} onClick={() => remove.current?.showModal()}>
            Delete
          </button>
        )}
        {picked.length > 0 && (
          <button type="button" className="ghost" onClick={() => setTicked(new Set())}>
            Clear
          </button>
        )}
      </div>
      <Table>
        <thead>
          <tr>
            <th className="tick" aria-label="Select" />
            <th>Item</th>
            <th>UPC</th>
            <th>Pieces</th>
            <th>Brand price</th>
            <th>Net for these</th>
            <th>Label</th>
            <th>Bill to</th>
          </tr>
        </thead>
        <tbody>
          {pos.map((p) => (
            <Fragment key={p.id}>
              <tr className="group">
                <td className="tick">
                  {selectAll(
                    p.lines.map((l) => l.id),
                    `Select all on ${p.number}`,
                  )}
                </td>
                <th scope="rowgroup" colSpan={7}>
                  {p.number}
                  <span className="note">
                    {p.about}
                    {p.document_id && (
                      <>
                        {" · "}
                        <Link href={`/files/${p.document_id}`}>Open the invoice</Link>
                      </>
                    )}
                  </span>
                </th>
              </tr>
              {p.lines.map((l) => (
                <tr key={l.id} className={ticked.has(l.id) ? "picked" : undefined}>
                  <td className="tick">
                    <input
                      type="checkbox"
                      name="selected"
                      value={l.id}
                      checked={ticked.has(l.id)}
                      onChange={(e) => toggle([l.id], e.target.checked)}
                      aria-label={`Select ${l.description}`}
                    />
                  </td>
                  <td>
                    {text(l, "description", "Name", { className: "line-note", required: true })}
                    {l.codes.length > 0 && <div className="note">{l.codes.join(" / ")}</div>}
                  </td>
                  <td>{text(l, "upc", "UPC", { inputMode: "numeric", style: { width: 136 } })}</td>
                  <td>
                    {text(l, "quantity", "Pieces", { type: "number", min: 1, required: true, className: "qty" })}
                    {l.quantity > 1 && (
                      <div>
                        <button
                          type="button"
                          className="ghost"
                          onClick={() => {
                            setSplitting(l);
                            split.current?.showModal();
                          }}
                        >
                          Split
                        </button>
                      </div>
                    )}
                  </td>
                  <td>
                    {text(l, "list_cost", "Brand price", { inputMode: "decimal", placeholder: "0.00", style: { width: 92 } })}
                    {l.bills_at && now(l).list_cost === plain(l.list_cost) && <div className="note">Bills at {money(l.bills_at)}</div>}
                  </td>
                  <td>{text(l, "net_amount", "Net amount", { inputMode: "decimal", placeholder: "optional", style: { width: 92 } })}</td>
                  <td>{text(l, "label", "Label", { list: listId, placeholder: "Add a label", style: { width: 150 } })}</td>
                  <td>
                    <select
                      aria-label={`Bill to, ${l.description}`}
                      style={{ width: 170 }}
                      value={now(l).customer_id}
                      onChange={(e) => edit(l, "customer_id", e.target.value)}
                    >
                      <option value="">Not decided</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </Table>

      <dialog ref={bill} aria-labelledby={`${listId}-bill`}>
        <div className="dialog-head">
          <h2 id={`${listId}-bill`}>Bill {countOf(picked.length, ITEMS)}</h2>
        </div>
        <div className="dialog-body form">
          {noCustomer.length > 0 && <p className="warn">Choose who to bill for: {noCustomer.map((l) => now(l).description).join(", ")}.</p>}
          {noPrice.length > 0 && <p className="warn">Enter the brand price for: {noPrice.map((l) => now(l).description).join(", ")}.</p>}
          {!noCustomer.length && !noPrice.length && (
            <>
              <p>These go to {billTo.join(" and ")} and show in To invoice, priced like the rest of the brand&apos;s frames.</p>
              <div className="row">
                <label>
                  Customer PO number (optional)
                  <input name="customer_po_number" placeholder="Uses the triage number" />
                </label>
                <label>
                  Shipped on
                  <input type="date" name="shipped_on" defaultValue={today} />
                </label>
              </div>
              <p className="note">If the customer already has a PO with that number, the items are added to it.</p>
            </>
          )}
          <div className="form-foot">
            {!noCustomer.length && !noPrice.length && (
              <SubmitButton name="intent" value="bill">
                Send to To invoice
              </SubmitButton>
            )}
            <button type="button" className="secondary" onClick={() => bill.current?.close()}>
              {noCustomer.length || noPrice.length ? "Close" : "Cancel"}
            </button>
          </div>
        </div>
      </dialog>

      <dialog ref={remove} className="confirm" aria-labelledby={`${listId}-delete`}>
        <div className="dialog-head">
          <h2 id={`${listId}-delete`}>Delete {countOf(picked.length, ITEMS)}?</h2>
        </div>
        <div className="dialog-body">
          <p>For something scanned by mistake. If the brand did invoice it, close it without billing instead.</p>
          <div className="btns">
            <button type="button" className="secondary" onClick={() => remove.current?.close()}>
              Cancel
            </button>
            <SubmitButton className="danger-solid" name="intent" value="delete">
              Delete
            </SubmitButton>
          </div>
        </div>
      </dialog>

      <dialog ref={split} aria-labelledby={`${listId}-split`}>
        <div className="dialog-head">
          <h2 id={`${listId}-split`}>Split {splitting?.description}</h2>
        </div>
        <div className="dialog-body form">
          {splitting && (
            <>
              <input type="hidden" name="split_id" value={splitting.id} />
              <label>
                Pieces to move to a second line, of {splitting.quantity}
                <input
                  key={splitting.id}
                  type="number"
                  name="split_quantity"
                  min={1}
                  max={splitting.quantity - 1}
                  defaultValue={1}
                  className="qty"
                />
              </label>
            </>
          )}
          <div className="form-foot">
            <SubmitButton name="intent" value="split">
              Split
            </SubmitButton>
            <button type="button" className="secondary" onClick={() => split.current?.close()}>
              Cancel
            </button>
          </div>
        </div>
      </dialog>
    </form>
  );
}
