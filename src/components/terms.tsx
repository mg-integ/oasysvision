import { endTerms } from "@/app/(app)/record-actions";
import { date } from "@/lib/format";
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
    <form action={endTerms} className="inline">
      <input type="hidden" name="table" value={table} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="back" value={back} />
      <input type="date" name="ends_on" required aria-label="End date" />{" "}
      <button className="secondary small">End on date</button>
    </form>
  );
}
