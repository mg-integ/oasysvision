"use client";

// Moves received items back, as if they never arrived. Asks first, listing the items; items already on a
// customer invoice stay until that invoice is deleted. The page opens it, and keeps it outside any other form.

import Link from "next/link";
import { useId, type RefObject } from "react";
import { undoReceiving } from "@/app/(app)/flow-actions";
import { SubmitButton } from "./submit-button";

export type ReceivedItem = {
  /** The receiving line. */
  id: string;
  frame: string;
  quantity: number;
  invoice: { id: string; number: string } | null;
};

const frames = (n: number) => `${n} frame${n === 1 ? "" : "s"}`;

export function UndoReceivingDialog({
  dialog,
  brandPoId,
  here,
  items,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  brandPoId: string;
  /** The page to show an error on. */
  here: string;
  items: ReceivedItem[];
}) {
  const titleId = useId();
  const movable = items.filter((i) => !i.invoice);
  const total = movable.reduce((n, i) => n + i.quantity, 0);
  const invoices = [...new Map(items.flatMap((i) => (i.invoice ? [[i.invoice.id, i.invoice] as const] : []))).values()];
  const close = () => dialog.current?.close();

  return (
    <dialog ref={dialog} aria-labelledby={titleId}>
      <div className="dialog-head">
        <h2 id={titleId}>{movable.length ? `Move ${frames(total)} back to not received?` : "These items are already invoiced"}</h2>
      </div>
      <div className="dialog-body form">
        {movable.length > 0 && (
          <div>
            They open again on the brand PO, as if they never arrived. If nothing else is left on their brand invoice, its uploaded file
            is removed too.
            <ul>
              {movable.slice(0, 8).map((i) => (
                <li key={i.id}>
                  {i.frame} · {i.quantity}
                </li>
              ))}
              {movable.length > 8 && <li>and {movable.length - 8} more</li>}
            </ul>
          </div>
        )}
        {invoices.length > 0 && (
          <div>
            {movable.length > 0 && "The other items you selected are already invoiced and stay as they are. "}
            To move invoiced items back, delete the customer invoice first:
            <ul>
              {invoices.map((i) => (
                <li key={i.id}>
                  <Link href={`/invoices/${i.id}`}>{i.number}</Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        <form action={undoReceiving} className="form-foot">
          <input type="hidden" name="brand_po_id" value={brandPoId} />
          <input type="hidden" name="here" value={here} />
          {movable.map((i) => (
            <input key={i.id} type="hidden" name="receiving_line" value={i.id} />
          ))}
          {movable.length > 0 && <SubmitButton>Move back</SubmitButton>}
          <button type="button" className="secondary" onClick={close}>
            {movable.length ? "Cancel" : "Close"}
          </button>
        </form>
      </div>
    </dialog>
  );
}
