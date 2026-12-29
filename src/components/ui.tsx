import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { label } from "@/lib/format";

export function PageHead({
  title,
  sub,
  back,
  status,
  children,
}: {
  title: string;
  sub?: ReactNode;
  back?: { href: string; label: string };
  status?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="head">
      <div>
        {back && (
          <Link className="crumb noprint" href={back.href}>
            <Icon name="left" />
            {back.label}
          </Link>
        )}
        <div className="title">
          <h1>{title}</h1>
          {status}
        </div>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {children && <div className="actions noprint">{children}</div>}
    </div>
  );
}

/** A panel's heading, with an optional line of help and an action on the right. */
export function CardHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="card-head">
      <div>
        <h2>{title}</h2>
        {note && <p className="note">{note}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}

/** A table that scrolls sideways inside its panel on small screens. */
export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  );
}

export function Badge({ value, kind, text }: { value: string; kind?: string; text?: string }) {
  return <span className={`badge ${kind ?? value}`}>{text ?? label(value)}</span>;
}

/** An invoice's status: once emailed it says so, until money comes in. */
export function InvoiceBadge({ status, emailedAt }: { status: string; emailedAt: string | null }) {
  return <Badge value={status === "issued" && emailedAt ? "emailed" : status} />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Stat({ k, v, s, href, bad }: { k: string; v: ReactNode; s?: ReactNode; href?: string; bad?: boolean }) {
  const body = (
    <>
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {s && <div className="s">{s}</div>}
    </>
  );
  const cls = bad ? "stat bad" : "stat";
  return href ? (
    <Link className={cls} href={href}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Today's date for date inputs, in the server's time zone. */
export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}
