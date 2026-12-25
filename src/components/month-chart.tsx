import type { CSSProperties } from "react";
import { money } from "@/lib/money";

export type Month = { label: string; full: string; profit: string; revenue: string; frames: number };

/** Profit by month as columns. Each column names its exact figures on hover, tap or keyboard focus. */
export function MonthChart({ months }: { months: Month[] }) {
  // Heights only: the figures shown are always the exact strings from the database.
  const values = months.map((m) => Number(m.profit));
  const top = Math.max(0, ...values);
  const span = top - Math.min(0, ...values) || 1;
  const zero = (top / span) * 100;
  return (
    <div className="chart" role="group" aria-label="Profit by month">
      {months.map((m, i) => {
        const v = values[i];
        const now = i === months.length - 1;
        const h = Math.max((Math.abs(v) / span) * 100, v ? 0.8 : 0);
        const bar: CSSProperties = v < 0 ? { top: `${zero}%`, height: `${h}%` } : { bottom: `${100 - zero}%`, height: `${h}%` };
        return (
          <div
            key={m.full}
            className={now ? "col now" : "col"}
            tabIndex={0}
            aria-label={`${m.full}: profit ${money(m.profit)}, revenue ${money(m.revenue)}, ${m.frames} frames`}
          >
            <div className="plot">
              <div className="zero-line" style={{ top: `${zero}%` }} />
              <div className={v < 0 ? "bar down" : "bar up"} style={bar} />
              {now && (
                <div className="val" style={{ bottom: `${100 - zero + (v > 0 ? h : 0)}%` }}>
                  {money(m.profit)}
                </div>
              )}
            </div>
            <div className="x">{m.label}</div>
            <div className="tip" aria-hidden="true">
              {m.full}
              <br />
              Profit {money(m.profit)}
              <br />
              Revenue {money(m.revenue)}
              <br />
              {m.frames} frames
            </div>
          </div>
        );
      })}
    </div>
  );
}
