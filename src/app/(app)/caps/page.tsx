import Link from "next/link";
import { CapsTable } from "@/components/caps-table";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { Empty, PageHead, Stat, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { CAP_PERIODS, capState } from "@/lib/caps";
import { capPeriod, capUsage } from "@/lib/caps-data";
import { createClient } from "@/lib/supabase/server";
import { saveCapPeriod } from "../cap-actions";

export const metadata = { title: "Ordering caps" };

export default async function CapsPage({ searchParams }: PageProps<"/caps">) {
  const by = (await searchParams).by === "brand" ? "brand" : "store";
  const here = by === "brand" ? "/caps?by=brand" : "/caps";
  const admin = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ period, name }, rows] = await Promise.all([capPeriod(supabase, todayISO()), capUsage(supabase, todayISO())]);
  const states = rows.map(capState);
  const over = states.filter((s) => s?.kind === "bad").length;
  const tight = states.filter((s) => s?.kind === "warn").length;

  return (
    <>
      <PageHead
        title="Ordering caps"
        sub={`How many pieces may be ordered from each store's account with a brand, per ${period}. A brand PO that would go over is held until you allow it.`}
      >
        {admin && (
          <form action={saveCapPeriod} className="inline">
            <input type="hidden" name="back" value={here} />
            <select name="period" defaultValue={period} key={period} aria-label="Caps count pieces per">
              {Object.entries(CAP_PERIODS).map(([v, l]) => (
                <option key={v} value={v}>
                  Per {l.toLowerCase()}
                </option>
              ))}
            </select>
            <SubmitButton className="secondary">Change period</SubmitButton>
          </form>
        )}
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="stats">
        <Stat k={`Ordered, ${name}`} v={rows.reduce((n, r) => n + r.ordered, 0).toLocaleString("en-US")} s="pieces" />
        <Stat k="Over the cap" v={over} s={over === 1 ? "account" : "accounts"} bad={over > 0} />
        <Stat k="Full, or not enough room" v={tight} s={tight === 1 ? "account" : "accounts"} />
        <Stat k="No cap set" v={rows.filter((r) => r.order_cap === null).length} s={`of ${rows.length} accounts`} />
      </div>
      <div className="tabs">
        <Link href="/caps" className={by === "store" ? "on" : ""}>
          By store
        </Link>
        <Link href="/caps?by=brand" className={by === "brand" ? "on" : ""}>
          By brand
        </Link>
      </div>
      <div className="card">
        {rows.length ? (
          <CapsTable key={by} rows={rows} by={by} here={here} name={name} />
        ) : (
          <Empty>
            No brand accounts yet. Add them on a <Link href="/stores">store&apos;s page</Link>, then set their caps here.
          </Empty>
        )}
      </div>
    </>
  );
}
