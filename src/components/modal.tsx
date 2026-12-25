"use client";

import { useId, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";

/** A button that opens a form in a dialog. */
export function Modal({
  trigger,
  title,
  icon = "plus",
  secondary,
  children,
}: {
  trigger: string;
  title: string;
  icon?: IconName;
  secondary?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  return (
    <>
      <button type="button" className={secondary ? "secondary small" : undefined} onClick={() => ref.current?.showModal()}>
        <Icon name={icon} />
        {trigger}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={id}
        onMouseDown={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
      >
        <div className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="ghost" aria-label="Close" onClick={() => ref.current?.close()}>
            <Icon name="close" />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
      </dialog>
    </>
  );
}
