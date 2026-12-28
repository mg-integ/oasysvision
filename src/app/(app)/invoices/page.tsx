import Link from "next/link";
import { Bulk, BulkAction, BulkBar, BulkDelete, Tick, TickAll } from "@/components/bulk";
import { Flash } from "@/components/flash";
import { Badge, CardHead, Empty, InvoiceBadge, PageHead, Stat, Table, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money } from "@/lib/money";
import { payInvoices } from "../bulk-actions";
import { ToInvoice } from "./to-invoice";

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
  const canDelete = isAdmin(await requireInternal());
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
      <PageHead title="Invoices" sub="Customer invoices, one per shipment." />
      <Flash searchParams={searchParams} />
      <div className="stats">
        {BUCKETS.map((b) => (
          <Stat key={b} k={BUCKET_LABEL[b]} v={money(balance(b))} bad={b !== "current" && Number(balance(b)) > 0} />
        ))}
      </div>
      <ToInvoice />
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
          <Bulk noun={["invoice", "invoices"]} items={data.map((i) => ({ id: i.id, name: `Invoice ${i.invoice_number}` }))}>
            <BulkBar>
              <BulkAction
                label="Mark paid"
                action={payInvoices}
                targets={Object.fromEntries(data.filter((i) => i.aging_bucket !== "paid").map((i) => [i.id, [`${i.id}:${i.balance}`]]))}
                skipped="already paid"
              >
                <p>Records a payment for the full balance of each invoice. Invoices of the same customer go on one payment.</p>
                <div className="row">
                  <label>
                    Received
                    <input type="date" name="received_on" defaultValue={todayISO()} required />
                  </label>
                  <label>
                    Method
                    <select name="method">
                      <option value="ach">ACH</option>
                      <option value="card">Card</option>
                      <option value="check">Check</option>
                      <option value="wire">Wire</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label>
                    Reference
                    <input name="reference" />
                  </label>
                </div>
              </BulkAction>
              {canDelete && <BulkDelete kind="invoice" />}
            </BulkBar>
            <Table>
              <thead>
                <tr>
                  <th className="tick">
                    <TickAll />
                  </th>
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
                    <td className="tick">
                      <Tick id={i.id} />
                    </td>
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
          </Bulk>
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
