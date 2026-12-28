"use client";

// The frames on one received shipment. Owner and partner can tick some and move them back to not received.

import { useRef, useState } from "react";
import { Table } from "@/components/ui";
import { UndoReceivingDialog, type ReceivedItem } from "@/components/undo-receiving";

export type ReceivedLine = ReceivedItem & { upc: string | null; price: string; cost: string };

export function ReceivedLines({
  brandPoId,
  here,
  lines,
  canUndo,
}: {
  brandPoId: string;
  here: string;
  lines: ReceivedLine[];
  canUndo: boolean;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const undo = useRef<HTMLDialogElement>(null);
  const picked = lines.filter((l) => selected.has(l.id));
  return (
    <>
      {canUndo && (
        <div className="bulk" role="group" aria-label="Change the selected items">
          <label className="check">
            <input
              type="checkbox"
              checked={picked.length > 0 && picked.length === lines.length}
              ref={(el) => {
                if (el) el.indeterminate = picked.length > 0 && picked.length < lines.length;
              }}
              onChange={(e) => setSelected(new Set(e.target.checked ? lines.map((l) => l.id) : []))}
            />
            <span role="status">{picked.length ? `${picked.length} selected` : "Select all"}</span>
          </label>
          <button type="button" className="secondary small" disabled={!picked.length} onClick={() => undo.current?.showModal()}>
            Move back to not received
          </button>
        </div>
      )}
      <Table>
        <thead>
          <tr>
            {canUndo && <th className="tick" aria-label="Select" />}
            <th>Frame</th>
            <th className="num">Shipped</th>
            <th className="num">Brand price</th>
            <th className="num">Our cost</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className={selected.has(l.id) ? "picked" : undefined}>
              {canUndo && (
                <td className="tick">
                  <input
                    type="checkbox"
                    aria-label={`Select ${l.frame}`}
                    checked={selected.has(l.id)}
                    onChange={(e) =>
                      setSelected((s) => {
                        const next = new Set(s);
                        if (e.target.checked) next.add(l.id);
                        else next.delete(l.id);
                        return next;
                      })
                    }
                  />
                </td>
              )}
              <td>
                {l.frame}
                {l.upc && <div className="note">{l.upc}</div>}
              </td>
              <td className="num">{l.quantity}</td>
              <td className="num">{l.price}</td>
              <td className="num">{l.cost}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      {canUndo && <UndoReceivingDialog dialog={undo} brandPoId={brandPoId} here={here} items={picked} />}
    </>
  );
}
