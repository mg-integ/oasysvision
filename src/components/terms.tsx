import { endTerms } from "@/app/(app)/record-actions";
import { date, label } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { Modal } from "./modal";
import { SubmitButton } from "./submit-button";
import { todayISO } from "./ui";

/** "Current" / "Ended" / "Future" for dated terms, and a small form to end open-ended terms. */
export function TermDates({ startsOn, endsOn }: { startsOn: string; endsOn: string | null }) {
  const t = todayISO();
  const state = startsOn > t ? "Future" : endsOn && endsOn < t ? "Ended" : "In force";
  return (
    <>
      {date(startsOn)} – {endsOn ? date(endsOn) : "open"}{" "}
      <span className={`badge ${state === "In force" ? "ok" : state === "Future" ? "new" : "warn"}`}>{state}</span>
    </>
  );
}

export function EndTermsForm({ table, id, back, endsOn }: { table: string; id: string; back: string; endsOn: string | null }) {
  if (endsOn) return null;
  return (
    <Modal secondary trigger="End" icon="close" title="Set an end date">
      <form action={endTerms} className="form">
        <input type="hidden" name="table" value={table} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="back" value={back} />
        <p className="note">The terms stay in force through this day. Past orders keep the terms saved on them.</p>
        <label>
          Last day
          <input type="date" name="ends_on" required />
        </label>
        <div>
          <SubmitButton>Save end date</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}

/** "50% of profit", "$4.00 flat fee per frame". */
export function payoutText(t: { method: string; rate_pct: string | null; flat_amount: string | null }): string {
  return t.method === "flat_per_frame"
    ? `${money(t.flat_amount)} flat fee per frame`
    : `${pct(t.rate_pct)} ${label(t.method).replace("% ", "")}`;
}
