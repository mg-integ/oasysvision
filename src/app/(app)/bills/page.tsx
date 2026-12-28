import Link from "next/link";
import { Bulk, BulkAction, BulkBar, Tick, TickAll } from "@/components/bulk";
import { Flash } from "@/components/flash";
import { dueText, PayBill } from "@/components/pay-bill";
import { Badge, CardHead, Empty, PageHead, Stat, Table, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import type { BillBucket, BillDue, BillSummary } from "@/lib/bills";
import { date } from "@/lib/format";
import { money } from "@/lib/money";
import { payBills, unpayBills } from "../bill-actions";

export const metadata = { title: "Upcoming bills" };

const BUCKETS: { key: BillBucket; label: string }[] = [
  { key: "overdue", label: "Past due" },
  { key: "week", label: "Next 7 days" },
  { key: "month", label: "8–30 days" },
  { key: "later", label: "After 30 days" },
  { key: "no_date", label: "No due date" },
];

export default async function BillsPage({ searchParams }: PageProps<"/bills">) {
  const sp = await searchParams;
  const show = sp.show === "paid" ? "paid" : "unpaid";
  const supabase = await createClient();
  const list = supabase.from("v_bill_dues").select("*").limit(300);
  const [{ data }, { data: summary }] = await Promise.all([
    show === "paid"
      ? list.not("paid_on", "is", null).order("paid_on", { ascending: false })
      : list.is("paid_on", null).order("due_date", { ascending: true, nullsFirst: true }).order("brand"),
    supabase.rpc("ov_bill_summary"),
  ]);
  const dues = (data ?? []) as BillDue[];
  const rows = (summary ?? []) as BillSummary[];
  const amount = (brand: string, bucket: BillBucket) => rows.find((r) => r.brand === brand && r.bucket === bucket)?.balance;
  const brands = [...new Set(rows.filter((r) => r.brand_id).map((r) => r.brand))].sort();
  const targets = Object.fromEntries(dues.map((d) => [d.id, [d.id]]));
  const here = show === "paid" ? "/bills?show=paid" : "/bills";

  return (
    <>
      <PageHead
        title="Upcoming bills"
        sub="What is owed on the brands' invoices, by the payment terms on each one. Bills are on the store's account with the brand."
      />
      <Flash searchParams={searchParams} />
      <div className="stats">
        {BUCKETS.filter((b) => b.key !== "no_date" || amount("Total", b.key)).map((b) => (
          <Stat key={b.key} k={b.label} v={money(amount("Total", b.key) ?? "0")} bad={b.key === "overdue" && !!amount("Total", b.key)} />
        ))}
      </div>
      <div className="tabs">
        <Link href="/bills" className={show === "unpaid" ? "on" : ""}>
          Unpaid
        </Link>
        <Link href="/bills?show=paid" className={show === "paid" ? "on" : ""}>
          Paid
        </Link>
      </div>
      <div className="card">
        {dues.length ? (
          <Bulk
            key={show}
            noun={["bill", "bills"]}
            items={dues.map((d) => ({
              id: d.id,
              name: `${d.brand} ${d.invoice_number ?? "invoice"}, ${money(d.amount)}`,
            }))}
          >
            <BulkBar>
              {show === "unpaid" ? (
                <BulkAction label="Mark paid" action={payBills} targets={targets} skipped="already paid">
                  <p className="note">This records that the brands were paid. What you owe the stores doesn&apos;t change.</p>
                  <div className="row">
                    <label>
                      Paid on
                      <input type="date" name="paid_on" defaultValue={todayISO()} required />
                    </label>
                    <label>
                      Reference
                      <input name="reference" />
                    </label>
                  </div>
                </BulkAction>
              ) : (
                <BulkAction label="Mark unpaid" action={unpayBills} targets={targets} skipped="not paid" />
              )}
            </BulkBar>
            <Table>
              <thead>
                <tr>
                  <th className="tick">
                    <TickAll />
                  </th>
                  <th>{show === "paid" ? "Paid" : "Due"}</th>
                  <th>Brand</th>
                  <th>Invoice</th>
                  <th>Store account</th>
                  <th>Terms</th>
                  <th className="num">Amount</th>
                  {show === "unpaid" && <th aria-label="Mark paid" />}
                </tr>
              </thead>
              <tbody>
                {dues.map((d) => (
                  <tr key={d.id}>
                    <td className="tick">
                      <Tick id={d.id} />
                    </td>
                    <td className="date">
                      {show === "paid" ? (
                        date(d.paid_on)
                      ) : d.due_date && d.days_left !== null ? (
                        <>
                          {date(d.due_date)}
                          {d.days_left < 0 ? (
                            <>
                              {" "}
                              <Badge value="bad" text={dueText(d.days_left)} />
                            </>
                          ) : (
                            <div className="note">{dueText(d.days_left)}</div>
                          )}
                        </>
                      ) : (
                        <Link href={`/bills/${d.brand_bill_id}`}>Set due date</Link>
                      )}
                    </td>
                    <td>{d.brand}</td>
                    <td>
                      <Link href={`/bills/${d.brand_bill_id}`}>{d.invoice_number ?? "No number"}</Link>
                      <div className="note">{date(d.invoice_date)}</div>
                    </td>
                    <td>
                      {d.store}
                      {d.account_number && <div className="note">{d.account_number}</div>}
                    </td>
                    <td>
                      {d.terms}
                      {d.parts > 1 && (
                        <div className="note">
                          Payment {d.part} of {d.parts}
                        </div>
                      )}
                    </td>
                    <td className="num">{money(d.amount)}</td>
                    {show === "unpaid" && (
                      <td className="act">
                        <PayBill due={d} back={here} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          </Bulk>
        ) : (
          <Empty>{show === "paid" ? "No bills marked paid yet." : "No unpaid bills. They appear when you receive a brand invoice."}</Empty>
        )}
      </div>
      {brands.length > 0 && (
        <div className="card">
          <CardHead title="Unpaid by brand" />
          <Table>
            <thead>
              <tr>
                <th>Brand</th>
                {BUCKETS.map((b) => (
                  <th key={b.key} className="num">
                    {b.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {brands.map((brand) => (
                <tr key={brand}>
                  <td>{brand}</td>
                  {BUCKETS.map((b) => (
                    <td key={b.key} className="num">
                      {money(amount(brand, b.key))}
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
