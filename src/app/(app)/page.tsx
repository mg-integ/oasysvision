import Link from "next/link";
import { Icon } from "@/components/icons";
import { MonthChart, type Month } from "@/components/month-chart";
import { Badge, CardHead, Empty, PageHead, Stat, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import type { BillSummary } from "@/lib/bills";
import { date } from "@/lib/format";
import { money } from "@/lib/money";

export const metadata = { title: "Overview" };

type Summary = { frames: number; revenue: string; profit: string; owner_total: string; partner_total: string };
type RecentOrder = {
  id: string;
  po_number: string;
  po_date: string;
  customers: { company_name: string } | null;
  customer_po_lines: { quantity: number }[];
  brand_pos: { id: string; our_po_number: string; status: string }[];
};

/** Adds decimal strings exactly, in cents, without floating point. */
function sum(xs: string[]): string {
  const cents = xs.reduce((acc, x) => {
    const [w, f = ""] = x.replace("-", "").split(".");
    const c = BigInt(w || "0") * BigInt(100) + BigInt((f + "00").slice(0, 2));
    return acc + (x.startsWith("-") ? -c : c);
  }, BigInt(0));
  const neg = cents < BigInt(0);
  const abs = neg ? -cents : cents;
  return `${neg ? "-" : ""}${abs / BigInt(100)}.${(abs % BigInt(100)).toString().padStart(2, "0")}`;
}

/** The last six calendar months, oldest first, as date ranges. */
function lastMonths() {
  const now = new Date();
  return Array.from({ length: 6 }, (_, i) => {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + i, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
    const name = (month: "short" | "long") => first.toLocaleDateString("en-US", { month, timeZone: "UTC" });
    return {
      from: first.toISOString().slice(0, 10),
      to: last.toISOString().slice(0, 10),
      label: name("short"),
      full: `${name("long")} ${first.getUTCFullYear()}`,
    };
  });
}

export default async function Overview() {
  const supabase = await createClient();
  const ranges = lastMonths();
  const [
    summaries,
    { data: aging },
    { data: balances },
    { count: toSend },
    { count: toReceive },
    { data: backOrders },
    { count: toInvoice },
    { count: late },
    { data: billRows },
    { data: recentRaw },
  ] = await Promise.all([
    Promise.all(ranges.map((r) => supabase.rpc("ov_profit_summary", { p_from: r.from, p_to: r.to }))),
    supabase.rpc("ov_aging_summary"),
    supabase.from("v_store_balances").select("due_now, not_yet_due"),
    supabase.from("brand_pos").select("id", { count: "exact", head: true }).eq("status", "new"),
    supabase.from("brand_pos").select("id", { count: "exact", head: true }).in("status", ["submitted", "partially_shipped"]),
    supabase.from("v_back_orders").select("qty_open"),
    supabase.from("v_receivings").select("id", { count: "exact", head: true }).is("invoice_id", null),
    supabase.from("v_invoices").select("id", { count: "exact", head: true }).neq("aging_bucket", "paid").gt("days_overdue", 0),
    supabase.rpc("ov_bill_summary"),
    supabase
      .from("customer_pos")
      .select("id, po_number, po_date, customers(company_name), customer_po_lines(quantity), brand_pos(id, our_po_number, status)")
      .order("po_date", { ascending: false })
      .limit(5),
  ]);
  const months: Month[] = ranges.map((r, i) => {
    const m = (summaries[i].data as Summary[] | null)?.[0];
    return { label: r.label, full: r.full, profit: m?.profit ?? "0", revenue: m?.revenue ?? "0", frames: m?.frames ?? 0 };
  });
  const m = (summaries[5].data as Summary[] | null)?.[0];
  const owedToUs = ((aging ?? []) as { customer: string; balance: string }[]).filter((a) => a.customer === "Total").map((a) => a.balance);
  const dueNow = sum((balances ?? []).map((b) => b.due_now));
  const waiting = sum((balances ?? []).map((b) => b.not_yet_due));
  const bo = (backOrders ?? []).reduce((s, r) => s + r.qty_open, 0);
  const bills = ((billRows ?? []) as BillSummary[]).filter((b) => b.brand === "Total");
  const billsIn = (...buckets: string[]) => bills.filter((b) => buckets.includes(b.bucket));
  const overdueBills = sum(billsIn("overdue").map((b) => b.balance));
  const recent = (recentRaw ?? []) as unknown as RecentOrder[];

  const queue = [
    { n: toSend ?? 0, text: "Brand POs to send", href: "/brand-pos?status=new" },
    { n: toReceive ?? 0, text: "Brand POs to receive", href: "/receive" },
    { n: toInvoice ?? 0, text: "Shipments to invoice", href: "/receivings" },
    { n: late ?? 0, text: "Invoices past due", href: "/invoices" },
    { n: billsIn("overdue", "week").reduce((s, b) => s + b.parts, 0), text: "Brand bills due within 7 days", href: "/bills" },
    { n: bo, text: "Frames on back order", href: "/back-orders" },
  ];

  return (
    <>
      <PageHead title="Overview" sub="Sample data only until the system is approved for real orders." />
      <div className="stats">
        <Stat k="Revenue this month" v={money(m?.revenue ?? "0")} s={`${m?.frames ?? 0} frames`} href="/profit" />
        <Stat
          k="Profit this month"
          v={money(m?.profit ?? "0")}
          s={`Owner ${money(m?.owner_total ?? "0")} · Partner ${money(m?.partner_total ?? "0")}`}
          href="/profit"
        />
        <Stat k="Owed to us" v={money(sum(owedToUs))} s="Unpaid customer invoices" href="/invoices" />
        <Stat
          k="Bills due in 30 days"
          v={money(sum(billsIn("overdue", "week", "month").map((b) => b.balance)))}
          s={overdueBills === "0.00" ? "Brand invoices, by their terms" : `${money(overdueBills)} past due`}
          href="/bills"
        />
        <Stat k="Owed to stores" v={money(sum([dueNow, waiting]))} s={`${money(dueNow)} due now`} href="/store-payouts" />
      </div>

      <div className="split even">
        <div className="card">
          <CardHead title="Profit by month">
            <Link href="/profit">See every sale</Link>
          </CardHead>
          <MonthChart months={months} />
        </div>
        <div className="card">
          <CardHead title="To do" />
          <ul className="queue">
            {queue.map((q) => (
              <li key={q.text}>
                <Link href={q.href} className={q.n ? undefined : "zero"}>
                  <b>{q.n}</b>
                  {q.text}
                  <Icon name="right" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="card">
        <CardHead title="Latest customer POs">
          <Link href="/orders">See all</Link>
        </CardHead>
        {recent.length ? (
          <Table>
            <thead>
              <tr>
                <th>Customer PO</th>
                <th>Customer</th>
                <th>Date</th>
                <th className="num">Frames</th>
                <th>Brand POs</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/orders/${r.id}`}>{r.po_number}</Link>
                  </td>
                  <td>{r.customers?.company_name}</td>
                  <td className="date">{date(r.po_date)}</td>
                  <td className="num">{r.customer_po_lines.reduce((s, l) => s + l.quantity, 0)}</td>
                  <td>
                    <div className="po-list">
                      {r.brand_pos.map((b) => (
                        <div key={b.id}>
                          <Link href={`/brand-pos/${b.id}`}>{b.our_po_number}</Link> <Badge value={b.status} />
                        </div>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>
            No orders yet. <Link href="/orders/new">Upload the first customer PO</Link>
          </Empty>
        )}
      </div>

      <details>
        <summary>How an order flows</summary>
        <ol className="note">
          <li>
            Upload the customer&apos;s PO (Excel or CSV) and pick the store. The app makes one brand PO per brand, with our PO number.
          </li>
          <li>
            Download each brand PO&apos;s file, send it, and mark it submitted. When the brand confirms, mark each line&apos;s status.
          </li>
          <li>Upload the brand&apos;s invoice, then scan or check off what arrived. Those frames are marked shipped.</li>
          <li>Invoice each shipment: brand price less the customer&apos;s discount, plus our profit. 30-day terms.</li>
          <li>Record the customer&apos;s payment; the profit is split with the store.</li>
        </ol>
      </details>
    </>
  );
}
