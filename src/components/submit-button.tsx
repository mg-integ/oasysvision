"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { useFormStatus } from "react-dom";

/** Submits its form; shows a spinner and blocks a second press while the server works. */
export function SubmitButton({ children, ...props }: ComponentProps<"button">) {
  const { pending, data } = useFormStatus();
  const ref = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  // With two submit buttons in a form, only the one pressed spins.
  const mine = pending && (!props.name || data?.get(props.name) === props.value);
  useEffect(() => {
    // A form in a dialog closes it once saved; the message shows at the top of the page.
    if (was.current && !pending) ref.current?.closest("dialog")?.close();
    was.current = pending;
  }, [pending]);
  return (
    <button {...props} ref={ref} type="submit" disabled={pending || props.disabled} data-pending={mine}>
      {children}
    </button>
  );
}
