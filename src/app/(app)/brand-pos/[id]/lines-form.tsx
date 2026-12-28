"use client";

// The frames on a brand PO: set statuses one by one, or tick several and change them together. Lines can be
// grouped by status. Shipped is never set by hand: receiving the brand invoice does that. Ticked lines that were
// received can be moved back to not received.

import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, Table } from "@/components/ui";
import { UndoReceivingDialog, type ReceivedItem } from "@/components/undo-receiving";
import { lineLabel } from "@/lib/format";
import { saveLineStatuses } from "../../flow-actions";

export type PoLine = {
  id: string;
  frame: string;
  upc: string | null;
  ordered: number;
  shipped: number;
  open: number;
  /** What the Status column shows: the line's own status, or Shipped / Discontinued once it is finished. */
  status: string;
  note: string | null;
  settable: boolean;
  /** What arrived on this line, receiving by receiving. */
  received: ReceivedItem[];
};

const STATUSES = ["pending", "in_stock", "backordered", "discontinued"];
const GROUPS = ["pending", "in_stock", "backordered", "partially_shipped", "shipped", "discontinued"];

// The grouping choice is remembered in this browser, so it survives a save and applies to every PO.
const GROUP_KEY = "brand-po-group-by-status";
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
function readGrouped() {
  try {
    return localStorage.getItem(GROUP_KEY) === "1";
  } catch {
    return false;
  }
}
function setGrouped(on: boolean) {
  try {
    localStorage.setItem(GROUP_KEY, on ? "1" : "0");
  } catch {
    // Storage is blocked: the lines stay ungrouped.
  }
  listeners.forEach((fn) => fn());
}

const items = (n: number) => `${n} item${n === 1 ? "" : "s"}`;

export function LinesForm({
  brandPoId,
  total,
  lines,
  canUndo,
}: {
  brandPoId: string;
  total: string;
  lines: PoLine[];
  /** Owner and partner: received items can be moved back. */
  canUndo: boolean;
}) {
  const grouped = useSyncExternalStore(subscribe, readGrouped, () => false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [closing, setClosing] = useState<PoLine[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const undo = useRef<HTMLDialogElement>(null);
  const submitter = useRef<HTMLElement | null>(null);
  const confirmed = useRef(false);

  const settable = lines.filter((l) => l.settable);
  const tickable = lines.filter((l) => l.settable || (canUndo && l.received.length > 0));
  const canTick = new Set(tickable.map((l) => l.id));
  const picked = tickable.filter((l) => selected.has(l.id));
  const pickedSettable = picked.filter((l) => l.settable).length;
  const pickedReceived = canUndo ? picked.flatMap((l) => l.received) : [];
  const anyReceived = canUndo && lines.some((l) => l.received.length > 0);

  function toggle(ids: string[], on: boolean) {
    setSelected((s) => {
      const next = new Set(s);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  /** A status picked on a ticked line goes to every ticked line. Nothing is saved until Save statuses. */
  function spreadStatus(id: string, status: string) {
    if (!selected.has(id)) return;
    for (const l of picked) {
      const box = form.current?.elements.namedItem(`status_${l.id}`);
      if (box instanceof HTMLSelectElement) box.value = status;
    }
  }

  /** Discontinued can't be undone, so ask before a save that would close lines. */
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    if (confirmed.current) {
      confirmed.current = false;
      return;
    }
    const button = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (button?.name === "set_all") return;
    const data = new FormData(e.currentTarget);
    const bulk = button?.name === "set_selected" ? button.value : null;
    const toClose = settable.filter((l) => (bulk && selected.has(l.id) ? bulk : data.get(`status_${l.id}`)) === "discontinued");
    if (!toClose.length) return;
    e.preventDefault();
    submitter.current = button;
    setClosing(toClose);
    dialog.current?.showModal();
  }

  /** A checkbox that ticks every line in `ids`; half-ticked when only some are. */
  function selectAll(ids: string[], label: string) {
    const n = ids.filter((id) => selected.has(id)).length;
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

  const row = (l: PoLine) => (
    <tr key={l.id} className={selected.has(l.id) ? "picked" : undefined}>
      {tickable.length > 0 && (
        <td className="tick">
          {canTick.has(l.id) && (
            <input
              type="checkbox"
              name="selected"
              value={l.id}
              checked={selected.has(l.id)}
              onChange={(e) => toggle([l.id], e.target.checked)}
              aria-label={`Select ${l.frame}`}
            />
          )}
        </td>
      )}
      <td>
        {l.frame}
        {l.upc && <div className="note">{l.upc}</div>}
      </td>
      <td className="num">{l.ordered}</td>
      <td className="num">{l.shipped}</td>
      <td className="num">{l.open}</td>
      <td>
        {l.settable ? (
          <>
            <input type="hidden" name="line" value={l.id} />
            {/* The key starts the box over when the saved status changes, e.g. once the PO is confirmed. */}
            <select
              key={l.status}
              name={`status_${l.id}`}
              defaultValue={l.status}
              onChange={(e) => spreadStatus(l.id, e.target.value)}
              aria-label={`Status of ${l.frame}`}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {lineLabel(s)}
                </option>
              ))}
            </select>
          </>
        ) : (
          <Badge value={l.status} text={lineLabel(l.status)} />
        )}
      </td>
      <td>{l.settable ? <input className="line-note" name={`note_${l.id}`} defaultValue={l.note ?? ""} aria-label={`Note on ${l.frame}`} /> : l.note}</td>
    </tr>
  );

  // Heading rows sit between the lines in one list, so switching the grouping keeps unsaved choices.
  const rows = grouped
    ? GROUPS.flatMap((status) => {
        const inGroup = lines.filter((l) => l.status === status);
        if (!inGroup.length) return [];
        const ids = inGroup.filter((l) => canTick.has(l.id)).map((l) => l.id);
        return [
          <tr key={status} className="group">
            {tickable.length > 0 && (
              <td className="tick">{ids.length > 0 && selectAll(ids, `Select all ${lineLabel(status)}`)}</td>
            )}
            <th scope="rowgroup" colSpan={6}>
              {lineLabel(status)} <span className="note">{items(inGroup.length)}</span>
            </th>
          </tr>,
          ...inGroup.map(row),
        ];
      })
    : lines.map(row);

  return (
    <>
      <form id="po-lines" ref={form} action={saveLineStatuses} onSubmit={onSubmit} className="card">
        <input type="hidden" name="brand_po_id" value={brandPoId} />
        <CardHead title="Frames" note={total}>
          <label className="check">
            <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} />
            Group by status
          </label>
          {settable.length > 0 && (
            <>
              {/* Save comes first: it is what Enter in a note presses. */}
              <SubmitButton>Save statuses</SubmitButton>
              <SubmitButton className="secondary" name="set_all" value="in_stock">
                Mark all in stock
              </SubmitButton>
            </>
          )}
        </CardHead>
        {tickable.length > 0 && (
          <div className="bulk" role="group" aria-label="Change the selected items">
            <label className="check">
              {selectAll(
                tickable.map((l) => l.id),
                "Select all items",
              )}
              <span role="status">{picked.length ? `${items(picked.length)} selected` : "Select all, or tick items"}</span>
            </label>
            {settable.length > 0 && (
              <>
                <span className="mark-as">Mark as</span>
                {STATUSES.map((s) => (
                  <SubmitButton key={s} className="secondary small" name="set_selected" value={s} disabled={!pickedSettable}>
                    {lineLabel(s)}
                  </SubmitButton>
                ))}
              </>
            )}
            {anyReceived && (
              <button
                type="button"
                className="secondary small"
                disabled={!pickedReceived.length}
                onClick={() => undo.current?.showModal()}
              >
                Move back to not received
              </button>
            )}
            {picked.length > 0 && (
              <button type="button" className="ghost" onClick={() => setSelected(new Set())}>
                Clear
              </button>
            )}
          </div>
        )}
        <Table>
          <thead>
            <tr>
              {tickable.length > 0 && <th className="tick" aria-label="Select" />}
              <th>Frame</th>
              <th className="num">Ordered</th>
              <th className="num">Shipped</th>
              <th className="num">Open</th>
              <th>Status</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>{rows}</tbody>
        </Table>
        {settable.length > 0 && (
          <p className="note" style={{ marginTop: 14 }}>
            Discontinued closes the line for good; the customer isn&apos;t billed for it.
          </p>
        )}
      </form>
      {anyReceived && (
        <UndoReceivingDialog dialog={undo} brandPoId={brandPoId} here={`/brand-pos/${brandPoId}`} items={pickedReceived} />
      )}

      <dialog ref={dialog} aria-labelledby="discontinue-title">
        <div className="dialog-head">
          <h2 id="discontinue-title">Discontinue {items(closing.length)}?</h2>
        </div>
        <div className="dialog-body form">
          <div>
            This closes what is still open on {closing.length === 1 ? "it" : "them"}, and it can&apos;t be undone.
            <ul>
              {closing.slice(0, 8).map((l) => (
                <li key={l.id}>
                  {l.frame} · {l.open} open
                </li>
              ))}
              {closing.length > 8 && <li>and {closing.length - 8} more</li>}
            </ul>
          </div>
          <div className="form-foot">
            <button
              type="button"
              onClick={() => {
                dialog.current?.close();
                confirmed.current = true;
                form.current?.requestSubmit(submitter.current);
              }}
            >
              Discontinue
            </button>
            <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
