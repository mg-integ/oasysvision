"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useId, useRef, useState } from "react";
import { setActive } from "@/app/(app)/record-actions";
import { deleteRecord, previewDelete } from "@/app/(app)/delete-actions";
import { blockerText, effectText, removeText, type DeleteKind, type DeletePreview } from "@/lib/delete";
import { isRecordKind, recordEffect, recordRemoves, usedByHref, usedByText, type RecordKind, type RecordPreview } from "@/lib/records";
import { Icon } from "./icons";
import { SubmitButton } from "./submit-button";

/** Deletes a record after showing what goes with it. Shown to the owner and partner only. */
export function DeleteButton({
  kind,
  id,
  name,
  after,
  iconOnly,
}: {
  kind: DeleteKind | RecordKind;
  id: string;
  /** What it is called, starting with a capital: "Invoice OV-INV-1001". */
  name: string;
  /** Where to go once it is gone. Left out, the page stays where it is. */
  after?: string;
  iconOnly?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pathname = usePathname();
  const params = new URLSearchParams(useSearchParams());
  params.delete("ok");
  params.delete("error");
  const here = params.size ? `${pathname}?${params}` : pathname;
  const [preview, setPreview] = useState<DeletePreview | RecordPreview | { error: string } | null>(null);

  async function open() {
    setPreview(null);
    ref.current?.showModal();
    try {
      setPreview(await previewDelete(kind, id));
    } catch {
      setPreview({ error: "Couldn't check this record. Close this and try again." });
    }
  }
  const lower = name.charAt(0).toLowerCase() + name.slice(1);
  const close = () => ref.current?.close();
  const facts = preview && !("error" in preview) ? preview : null;
  // A customer, store, brand or manufacturer is held by the orders that use it; other records by money.
  const record = facts && "uses" in facts ? facts : null;
  const order = facts && "blockers" in facts ? facts : null;
  const blocked = record ? record.use_count > 0 : order !== null && order.blockers.length > 0;
  const extra = order?.removes.length ?? 0;
  const goes = record ? recordRemoves(record) : (order?.removes ?? []).map(removeText);

  return (
    <>
      <button
        type="button"
        className={iconOnly ? "ghost danger" : "secondary small danger"}
        aria-label={iconOnly ? `Delete ${lower}` : undefined}
        title={iconOnly ? "Delete" : undefined}
        onClick={open}
      >
        <Icon name="trash" />
        {!iconOnly && "Delete"}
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
          <h2 id={titleId}>{blocked ? `${name} can't be deleted yet` : `Delete ${lower}?`}</h2>
          <button type="button" className="ghost" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <div className="dialog-body" aria-live="polite">
          {!preview && <p className="note">Checking what&apos;s linked to it…</p>}
          {preview && "error" in preview && <p>{preview.error}</p>}
          {record && blocked && isRecordKind(kind) && (
            <>
              <p>
                It&apos;s used on the records below.{" "}
                {record.active ? "Mark it inactive to keep them and stop using it, or delete these first:" : "Delete these first, then come back:"}
              </p>
              <ul>
                {record.uses.map((u) => (
                  <li key={u.id}>
                    <Link href={usedByHref(kind, id, u)} onClick={close}>
                      {usedByText(u)}
                    </Link>
                  </li>
                ))}
                {record.use_count > record.uses.length && <li>and {record.use_count - record.uses.length} more</li>}
              </ul>
            </>
          )}
          {order && blocked && (
            <>
              <p>Money is recorded against it. Delete these first, then come back:</p>
              <ul>
                {order.blockers.map((b) => (
                  <li key={b.kind === "payment" ? b.id + b.invoice_id : b.id}>
                    <Link href={b.kind === "payment" ? `/invoices/${b.invoice_id}` : "/store-payouts"} onClick={close}>
                      {blockerText(b)}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {facts && !blocked && (
            <>
              {goes.length > 0 && (
                <>
                  <p>This also deletes:</p>
                  <ul>
                    {goes.map((text, i) => (
                      <li key={i}>{text}</li>
                    ))}
                  </ul>
                </>
              )}
              <p>{isRecordKind(kind) ? record && recordEffect(kind, record) : order && effectText(kind, order)}</p>
            </>
          )}
          <form action={deleteRecord} className="btns">
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="name" value={name} />
            <input type="hidden" name="here" value={here} />
            <input type="hidden" name="after" value={after ?? here} />
            <input type="hidden" name="token" value={facts?.token ?? ""} />
            <input type="hidden" name="active" value="false" />
            <button type="button" className="secondary" onClick={close}>
              {blocked ? "Close" : "Cancel"}
            </button>
            {facts && !blocked && (
              <SubmitButton className="danger-solid">
                {extra ? `Delete all ${extra + 1}` : "Delete"}
              </SubmitButton>
            )}
            {record?.active && blocked && <SubmitButton formAction={setActive}>Mark inactive</SubmitButton>}
          </form>
        </div>
      </dialog>
    </>
  );
}
