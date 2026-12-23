import Link from "next/link";
import { PageHead, Stat } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { money } from "@/lib/money";

export const metadata = { title: "Overview" };

export default async function Overview() {
  const supabase = await createClient();
  const monthStart = new Date().toISOString().slice(0, 8) + "01";
  const [{ data: month }, { data: aging }, { data: balances }, { count: openPos }, { data: backOrders }, { count: toInvoice }] = await Promise.all([
    supabase.rpc("ov_profit_summary", { p_from: monthStart }),
    supabase.rpc("ov_aging_summary"),
    supabase.from("v_store_balances").select("due_now, not_yet_due"),
    supabase.from("brand_pos").select("id", { count: "exact", head: true }).in("status", ["new", "submitted", "partially_shipped"]),
    supabase.from("v_back_orders").select("qty_open"),
    supabase.from("v_receivings").select("id", { count: "exact", head: true }).is("invoice_id", null),
  ]);
  const m = (month as { revenue: string; profit: string; owner_total: string; partner_total: string }[] | null)?.[0];
  const owedToUs = ((aging ?? []) as { customer: string; balance: string }[])
    .filter((a) => a.customer === "Total")
    .map((a) => a.balance);
  const sum = (xs: string[]) => {
    // exact cents addition without floating point
    const cents = xs.reduce((acc, x) => {
      const [w, f = ""] = x.replace("-", "").split(".");
      const c = BigInt(w || "0") * BigInt(100) + BigInt((f + "00").slice(0, 2));
      return acc + (x.startsWith("-") ? -c : c);
    }, BigInt(0));
    const neg = cents < BigInt(0);
    const abs = neg ? -cents : cents;
    return `${neg ? "-" : ""}${abs / BigInt(100)}.${(abs % BigInt(100)).toString().padStart(2, "0")}`;
  };
  const owedByUs = sum((balances ?? []).flatMap((b) => [b.due_now, b.not_yet_due]));
  const bo = (backOrders ?? []).reduce((s, r) => s + r.qty_open, 0);

  return (
    <>
      <PageHead title="Overview" sub="Sample data only until the system is approved for real orders." />
      <div className="stats">
        <Stat k="Revenue this month" v={money(m?.revenue ?? "0")} />
        <Stat k="Profit this month" v={money(m?.profit ?? "0")} />
        <Stat k="Owner this month" v={money(m?.owner_total ?? "0")} />
        <Stat k="Partner this month" v={money(m?.partner_total ?? "0")} />
      </div>
      <div className="stats">
        <Stat k="Owed to us (unpaid invoices)" v={<Link href="/invoices">{money(sum(owedToUs))}</Link>} />
        <Stat k="Owed by us (to stores)" v={<Link href="/store-payouts">{money(owedByUs)}</Link>} />
        <Stat k="Open brand POs" v={<Link href="/receive">{openPos ?? 0}</Link>} />
        <Stat k="Frames on back order" v={<Link href="/back-orders">{bo}</Link>} />
        <Stat k="Shipments to invoice" v={<Link href="/receivings">{toInvoice ?? 0}</Link>} />
      </div>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>How an order flows</h2>
        <ol>
          <li>
            <Link href="/orders/new">Upload the customer&apos;s PO</Link> (Excel or CSV) and pick the store. The app makes one brand PO per brand,
            with our PO number.
          </li>
          <li>Download each brand PO&apos;s file (columns follow the store&apos;s rules for that brand), send it, and mark it submitted.</li>
          <li>When the brand confirms, mark each line in stock, backordered or discontinued.</li>
          <li>
            <Link href="/receive">Upload the brand&apos;s invoice</Link>, scan or check off what arrived, and mark it shipped.
          </li>
          <li>Invoice each shipment: brand price less the customer&apos;s discount, plus our profit. 30-day terms.</li>
          <li>Record the customer&apos;s payment; the profit is split with the store.</li>
        </ol>
      </div>
    </>
  );
}
