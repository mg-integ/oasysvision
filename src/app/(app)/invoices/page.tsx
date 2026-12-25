import Link from "next/link";
import { Flash } from "@/components/flash";
import { Badge, CardHead, Empty, InvoiceBadge, PageHead, Stat, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money } from "@/lib/money";

export const metadata = { title: "Invoices" };

const BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const;
const BUCKET_LABEL: Record<string, string> = {
  current: "Not yet due",
  "1-30": "1–30 days late",
  "31-60": "31–60 days late",
  "61-90": "61–90 days late",
  "90+": "Over 90 days late",
};

export default async function InvoicesPage({ searchParams }: PageProps<"/invoices">) {
  const sp = await searchParams;
  const show = typeof sp.show === "string" ? sp.show : "unpaid";
  const supabase = await createClient();
  const [{ data }, { data: aging }] = await Promise.all([
    (() => {
      let q = supabase.from("v_invoices").select("*").order("invoice_date", { ascending: false }).limit(300);
      if (show === "unpaid") q = q.neq("aging_bucket", "paid");
      return q;
    })(),
    supabase.rpc("ov_aging_summary"),
  ]);
  const agingRows = (aging ?? []) as { customer: string; customer_id: string; bucket: string; balance: string }[];
  const customers = [...new Set(agingRows.map((a) => a.customer))];
  const balance = (bucket: string) => agingRows.find((a) => a.customer === "Total" && a.bucket === bucket)?.balance ?? "0";

  return (
    <>
      <PageHead title="Invoices" sub="Customer invoices, one per shipment. Issued invoices never change; corrections are credit notes." />
      <Flash searchParams={searchParams} />
      <div className="stats">
        {BUCKETS.map((b) => (
          <Stat key={b} k={BUCKET_LABEL[b]} v={money(balance(b))} bad={b !== "current" && Number(balance(b)) > 0} />
        ))}
      </div>
      <div className="tabs">
        <Link href="/invoices" className={show === "unpaid" ? "on" : ""}>
          Unpaid
        </Link>
        <Link href="/invoices?show=all" className={show === "all" ? "on" : ""}>
          All
        </Link>
      </div>
      <div className="card">
        {data?.length ? (
          <Table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Customer PO</th>
                <th>Date</th>
                <th>Due</th>
                <th>Status</th>
                <th className="num">Total</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {data.map((i) => (
                <tr key={i.id}>
                  <td>
                    <Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link>
                  </td>
                  <td>{i.customer}</td>
                  <td>
                    <Link href={`/orders/${i.customer_po_id}`}>{i.customer_po_number}</Link>
                  </td>
                  <td className="date">{date(i.invoice_date)}</td>
                  <td className="date">
                    {date(i.due_date)}{" "}
                    {i.days_overdue > 0 && i.aging_bucket !== "paid" && <Badge value="bad" text={`${i.days_overdue} days late`} />}
                  </td>
                  <td>
                    <InvoiceBadge status={i.status} emailedAt={i.emailed_at} />
                  </td>
                  <td className="num">{money(i.total)}</td>
                  <td className="num">{money(i.balance)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>No invoices{show === "unpaid" ? " unpaid" : ""}.</Empty>
        )}
      </div>
      {customers.filter((c) => c !== "Total").length > 0 && (
        <div className="card">
          <CardHead title="Unpaid by customer" />
          <Table>
            <thead>
              <tr>
                <th>Customer</th>
                {BUCKETS.map((b) => (
                  <th key={b} className="num">
                    {BUCKET_LABEL[b]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {customers
                .filter((c) => c !== "Total")
                .map((c) => (
                  <tr key={c}>
                    <td>{c}</td>
                    {BUCKETS.map((b) => (
                      <td key={b} className="num">
                        {money(agingRows.find((a) => a.customer === c && a.bucket === b)?.balance ?? "")}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}
