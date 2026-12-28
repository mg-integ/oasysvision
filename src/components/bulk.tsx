"use client";

// Checkboxes for any list. Wrap the bar and the table in <Bulk>, put <TickAll> in the heading row and <Tick>
// in each row, and the actions in <BulkBar>. The table itself stays an ordinary server-rendered one.
// (Customers, stores, manufacturers, brands and frames use PickList, which also has search and tabs.)

import { createContext, useContext, useId, useRef, useState, type ReactNode } from "react";
import { deleteRecords, previewDeletes, type PreviewResult } from "@/app/(app)/bulk-actions";
import { countOf, type Noun } from "@/lib/bulk";
import { blockerText, effectText, removeText, type DeleteKind } from "@/lib/delete";
import { useHere } from "@/lib/use-here";
import { Icon } from "./icons";
import { SubmitButton } from "./submit-button";

export type BulkItem = { id: string; name: string };

type Selection = {
  noun: Noun;
  items: BulkItem[];
  picked: BulkItem[];
  has: (id: string) => boolean;
  toggle: (ids: string[], on: boolean) => void;
};

const Context = createContext<Selection | null>(null);

function useBulk(): Selection {
  const s = useContext(Context);
  if (!s) throw new Error("Use this inside <Bulk>");
  return s;
}

export function Bulk({ noun, items, children }: { noun: Noun; items: BulkItem[]; children: ReactNode }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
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
  // Only rows on the page count: one that was deleted or filtered away can't be changed unseen.
  const picked = items.filter((i) => selected.has(i.id));
  return <Context value={{ noun, items, picked, has: (id) => selected.has(id), toggle }}>{children}</Context>;
}

/** Ticks every row, or only `ids` when a list is split into groups. Half-ticked when only some are. */
export function TickAll({ ids, label }: { ids?: string[]; label?: string }) {
  const { items, noun, has, toggle } = useBulk();
  const all = ids ?? items.map((i) => i.id);
  const n = all.filter(has).length;
  return (
    <input
      type="checkbox"
      aria-label={label ?? `Select all ${noun[1]}`}
      checked={n > 0 && n === all.length}
      ref={(el) => {
        if (el) el.indeterminate = n > 0 && n < all.length;
      }}
      onChange={(e) => toggle(all, e.target.checked)}
    />
  );
}

export function Tick({ id }: { id: string }) {
  const { items, has, toggle } = useBulk();
  return (
    <input
      type="checkbox"
      className="bulk-tick"
      checked={has(id)}
      onChange={(e) => toggle([id], e.target.checked)}
      aria-label={`Select ${items.find((i) => i.id === id)?.name ?? "row"}`}
    />
  );
}

/** The actions for the ticked rows. Sits above the list and stays in view while it scrolls. */
export function BulkBar({ children }: { children: ReactNode }) {
  const { noun, picked, toggle } = useBulk();
  return (
    <div className="bulk" role="group" aria-label={`Change the selected ${noun[1]}`}>
      <span className="count" role="status">
        {picked.length ? `${picked.length} selected` : `Tick ${noun[1]} to change them`}
      </span>
      {children}
      {picked.length > 0 && (
        <button
          type="button"
          className="ghost"
          onClick={() =>
            toggle(
              picked.map((p) => p.id),
              false,
            )
          }
        >
          Clear
        </button>
      )}
    </div>
  );
}

/** One change to the ticked rows, confirmed in a dialog that holds the fields it needs. */
export function BulkAction({
  label,
  title,
  action,
  targets,
  skipped,
  submit,
  children,
}: {
  label: string;
  /** The dialog's heading, before the count: "Mark submitted" gives "Mark submitted: 3 brand POs". */
  title?: string;
  action: (form: FormData) => Promise<void>;
  /** Rows this can change, each with the values to send. A ticked row that isn't here is left alone. */
  targets: Record<string, string[]>;
  /** Why some rows are left alone, after the count: "already submitted". */
  skipped: string;
  submit?: string;
  children?: ReactNode;
}) {
  const { noun, picked } = useBulk();
  const here = useHere();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const usable = picked.filter((p) => targets[p.id]?.length);
  const left = picked.length - usable.length;
  const close = () => ref.current?.close();
  return (
    <>
      <button
        type="button"
        className="secondary small"
        disabled={!usable.length}
        title={picked.length && !usable.length ? `The selected ${noun[1]} are ${skipped}` : undefined}
        onClick={() => ref.current?.showModal()}
      >
        {label}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        onMouseDown={(e) => {
          if (e.target === ref.current) close();
        }}
      >
        <div className="dialog-head">
          <h2 id={titleId}>
            {title ?? label}: {countOf(usable.length, noun)}
          </h2>
          <button type="button" className="ghost" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <div className="dialog-body">
          <form action={action} className="form">
            <input type="hidden" name="here" value={here} />
            {usable.flatMap((p) =>
              targets[p.id].map((value) => (
                <span key={value} hidden>
                  <input type="hidden" name="target" value={value} />
                  <input type="hidden" name="target_name" value={p.name} />
                </span>
              )),
            )}
            {left > 0 && (
              <p className="note">
                {left} of the {picked.length} selected {left === 1 ? "is" : "are"} left alone: {skipped}.
              </p>
            )}
            {children}
            <div className="form-foot">
              <SubmitButton>{submit ?? label}</SubmitButton>
              <button type="button" className="secondary" onClick={close}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      </dialog>
    </>
  );
}

/** Deletes the ticked records after showing what goes with them and which ones can't go. Owner and partner only. */
export function BulkDelete({ kind }: { kind: DeleteKind }) {
  const { noun, picked } = useBulk();
  const here = useHere();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [checked, setChecked] = useState<{ items: BulkItem[]; results: PreviewResult[] } | { error: string } | null>(null);
  const run = useRef(0);

  async function open() {
    const items = picked;
    const mine = ++run.current;
    setChecked(null);
    ref.current?.showModal();
    let next: typeof checked;
    try {
      const results = await previewDeletes(
        kind,
        items.map((i) => i.id),
      );
      next = "error" in results ? results : { items, results };
    } catch {
      next = { error: "Couldn't check these records. Close this and try again." };
    }
    // Closed and opened again with other rows meanwhile: this answer is out of date.
    if (mine === run.current) setChecked(next);
  }
  const close = () => ref.current?.close();

  const facts = checked && "items" in checked ? checked : null;
  const rows = facts?.items.map((item, i) => ({ item, result: facts.results[i] })) ?? [];
  const ready = rows.flatMap(({ item, result }) => ("error" in result || result.blockers.length ? [] : [{ item, preview: result }]));
  const kept = rows.flatMap(({ item, result }) => {
    if ("error" in result) return [{ item, why: result.error }];
    return result.blockers.length ? [{ item, why: result.blockers.map(blockerText).join("; ") }] : [];
  });
  const goes = ready.flatMap((r) => r.preview.removes);
  const effects = [...new Set(ready.map((r) => effectText(kind, r.preview)))];

  return (
    <>
      <button type="button" className="secondary small danger" disabled={!picked.length} onClick={open}>
        <Icon name="trash" />
        Delete
      </button>
      <dialog
        ref={ref}
        className="confirm"
        aria-labelledby={titleId}
        onMouseDown={(e) => {
          if (e.target === ref.current) close();
        }}
      >
        <div className="dialog-head">
          <h2 id={titleId}>
            {facts && !ready.length ? "These can't be deleted yet" : `Delete ${countOf(facts ? ready.length : picked.length, noun)}?`}
          </h2>
          <button type="button" className="ghost" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <div className="dialog-body" aria-live="polite">
          {!checked && <p className="note">Checking what&apos;s linked to them…</p>}
          {checked && "error" in checked && <p>{checked.error}</p>}
          {ready.length > 0 && (
            <>
              <ul>
                {ready.map(({ item }) => (
                  <li key={item.id}>{item.name}</li>
                ))}
              </ul>
              {goes.length > 0 && (
                <>
                  <p>This also deletes:</p>
                  <ul>
                    {goes.map((r) => (
                      <li key={r.kind + r.id}>{removeText(r)}</li>
                    ))}
                  </ul>
                </>
              )}
              {effects.length === 1 ? (
                <p>{effects[0]}</p>
              ) : (
                <ul>
                  {effects.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              )}
            </>
          )}
          {kept.length > 0 && (
            <>
              <p>{ready.length ? `${kept.length} can't be deleted yet and will stay:` : "Delete what's recorded against them first, then come back:"}</p>
              <ul>
                {kept.map(({ item, why }) => (
                  <li key={item.id}>
                    {item.name}: {why}
                  </li>
                ))}
              </ul>
            </>
          )}
          <form action={deleteRecords} className="btns">
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="here" value={here} />
            <input type="hidden" name="one" value={noun[0]} />
            <input type="hidden" name="many" value={noun[1]} />
            {ready.map(({ item, preview }) => (
              <span key={item.id} hidden>
                <input type="hidden" name="target" value={item.id} />
                <input type="hidden" name="target_name" value={item.name} />
                <input type="hidden" name="token" value={preview.token} />
              </span>
            ))}
            <button type="button" className="secondary" onClick={close}>
              {ready.length ? "Cancel" : "Close"}
            </button>
            {ready.length > 0 && (
              <SubmitButton className="danger-solid">{`Delete ${goes.length ? "all " : ""}${ready.length + goes.length}`}</SubmitButton>
            )}
          </form>
        </div>
      </dialog>
    </>
  );
}
