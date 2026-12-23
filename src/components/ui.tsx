import type { ReactNode } from "react";
import { label } from "@/lib/format";

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="head">
      <div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {children && <div className="noprint">{children}</div>}
    </div>
  );
}

export function Badge({ value, kind, text }: { value: string; kind?: string; text?: string }) {
  return <span className={`badge ${kind ?? value}`}>{text ?? label(value)}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Stat({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="stat">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
    </div>
  );
}

/** Today's date for date inputs, in the server's time zone. */
export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}
