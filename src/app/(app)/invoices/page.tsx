import Link from "next/link";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead, Stat } from "@/components/ui";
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
  const totals = agingRows.filter((a) => a.customer === "Total");

  return (
    <>
      <PageHead title="Invoices" sub="Customer invoices, one per shipment. Issued invoices never change; corrections are credit notes." />
      <Flash searchParams={searchParams} />
      <div className="stats">
        {BUCKETS.map((b) => (
          <Stat key={b} k={BUCKET_LABEL[b]} v={money(totals.find((t) => t.bucket === b)?.balance ?? "0")} />
        ))}
      </div>
      {customers.filter((c) => c !== "Total").length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Unpaid by customer</h2>
          <table>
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
          </table>
        </div>
      )}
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
          <table>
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
                  <td>{date(i.invoice_date)}</td>
                  <td>
                    {date(i.due_date)}
                    {i.days_overdue > 0 && i.aging_bucket !== "paid" && <div className="badge bad">{i.days_overdue} days late</div>}
                  </td>
                  <td>
                    <Badge value={i.status} />
                  </td>
                  <td className="num">{money(i.total)}</td>
                  <td className="num">{money(i.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No invoices{show === "unpaid" ? " unpaid" : ""}.</Empty>
        )}
      </div>
    </>
  );
}
