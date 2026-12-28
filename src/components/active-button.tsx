import { setActive } from "@/app/(app)/record-actions";
import type { RecordKind } from "@/lib/records";
import { SubmitButton } from "./submit-button";

/** Marks one record active or inactive, from its own page. */
export function ActiveButton({ kind, id, active, here }: { kind: RecordKind; id: string; active: boolean; here: string }) {
  return (
    <form action={setActive}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={String(!active)} />
      <input type="hidden" name="here" value={here} />
      <SubmitButton className="secondary small">{active ? "Mark inactive" : "Mark active"}</SubmitButton>
    </form>
  );
}
