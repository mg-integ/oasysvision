import Link from "next/link";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead, Stat, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money } from "@/lib/money";

export const metadata = { title: "Profit" };

type Summary = {
  frames: number;
  revenue: string;
  store_cost: string;
  profit: string;
  store_payout: string;
  oasys_share: string;
  owner_share: string;
  partner_share: string;
  rebates_received_oasys: string;
  rebates_owner: string;
  rebates_partner: string;
  rebates_pending: string;
  owner_total: string;
  partner_total: string;
  loss_lines: number;
};

export default async function ProfitPage({ searchParams }: PageProps<"/profit">) {
  const sp = await searchParams;
  const f = (k: string) => (typeof sp[k] === "string" && sp[k] !== "" ? (sp[k] as string) : null);
  const filters = { from: f("from"), to: f("to"), customer: f("customer"), brand: f("brand"), store: f("store"), po: f("po") };
  const supabase = await createClient();

  let customerPoId: string | null = null;
  if (filters.po) {
    const { data: ids } = await supabase.rpc("ov_find_orders", { p_query: filters.po });
    customerPoId = (ids as string[] | null)?.[0] ?? "00000000-0000-0000-0000-000000000000";
  }

  let lineQuery = supabase.from("v_profit_lines").select("*").order("entry_date", { ascending: false }).limit(500);
  if (filters.from) lineQuery = lineQuery.gte("entry_date", filters.from);
  if (filters.to) lineQuery = lineQuery.lte("entry_date", filters.to);
  if (filters.customer) lineQuery = lineQuery.eq("customer_id", filters.customer);
  if (filters.brand) lineQuery = lineQuery.eq("brand_id", filters.brand);
  if (filters.store) lineQuery = lineQuery.eq("store_id", filters.store);
  if (customerPoId) lineQuery = lineQuery.eq("customer_po_id", customerPoId);

  const [{ data: summaryRows, error }, { data: lines }, { data: customers }, { data: brands }, { data: stores }] = await Promise.all([
    supabase.rpc("ov_profit_summary", {
      p_from: filters.from,
      p_to: filters.to,
      p_customer_id: filters.customer,
      p_brand_id: filters.brand,
      p_store_id: filters.store,
      p_customer_po_id: customerPoId,
    }),
    lineQuery,
    supabase.from("customers").select("id, company_name").order("company_name"),
    supabase.from("brands").select("id, name").order("name"),
    supabase.from("stores").select("id, name").order("name"),
  ]);
  const s = (summaryRows as Summary[] | null)?.[0];

  return (
    <>
      <PageHead title="Profit" sub="What each sale made, and how it is shared between the store, the owner and the partner." />
      <Flash searchParams={searchParams} />
      {error && <div className="flash error">{error.message}</div>}
      <form className="card row filters">
        <label>
          From
          <input type="date" name="from" defaultValue={filters.from ?? ""} />
        </label>
        <label>
          To
          <input type="date" name="to" defaultValue={filters.to ?? ""} />
        </label>
        <label>
          Customer
          <select name="customer" defaultValue={filters.customer ?? ""}>
            <option value="">All</option>
            {customers?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.company_name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Brand
          <select name="brand" defaultValue={filters.brand ?? ""}>
            <option value="">All</option>
            {brands?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Store
          <select name="store" defaultValue={filters.store ?? ""}>
            <option value="">All</option>
            {stores?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          PO number
          <input name="po" defaultValue={filters.po ?? ""} />
        </label>
        <div className="actions">
          <button className="secondary">Filter</button>
          {Object.values(filters).some(Boolean) && <Link href="/profit">Clear</Link>}
        </div>
      </form>

      {s && (
        <>
          <div className="stats">
            <Stat k="Revenue" v={money(s.revenue)} s="Before shipping and tax" />
            <Stat k="Store cost" v={money(s.store_cost)} s={`${s.frames} frames`} />
            <Stat k="Profit" v={money(s.profit)} s="Revenue less store cost" />
            <Stat k="Store payouts" v={money(s.store_payout)} s="The stores' share" />
            <Stat k="Oasys Vision share" v={money(s.oasys_share)} s="Profit less payouts" />
          </div>
          <div className="stats">
            <Stat k="Owner total" v={money(s.owner_total)} s={`Sales ${money(s.owner_share)} · rebates ${money(s.rebates_owner)}`} />
            <Stat
              k="Partner total"
              v={money(s.partner_total)}
              s={`Sales ${money(s.partner_share)} · rebates ${money(s.rebates_partner)}`}
            />
            <Stat k="Rebates received" v={money(s.rebates_received_oasys)} s="Our part" />
            <Stat k="Rebates expected" v={money(s.rebates_pending)} s="Not in profit yet" />
          </div>
          {s.loss_lines > 0 && (
            <div className="flash error">{s.loss_lines} line(s) paid the store more than their profit. Review them below.</div>
          )}
        </>
      )}

      <div className="card">
        {lines?.length ? (
          <Table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer / PO</th>
                <th>Store / brand</th>
                <th>Frame</th>
                <th className="num">Qty</th>
                <th className="num">Revenue</th>
                <th className="num">Store cost</th>
                <th className="num">Profit</th>
                <th className="num">Payout</th>
                <th className="num">Owner</th>
                <th className="num">Partner</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td>
                    <Link href={`/invoices/${l.invoice_id}`}>{l.invoice_number}</Link>
                    <div className="note">
                      {l.is_credit && `Credit ${l.credit_number} · `}
                      {date(l.entry_date)}
                    </div>
                    {l.loss_flag && <Badge value="bad" text="Review" />}
                  </td>
                  <td>
                    {l.customer}
                    <div className="note">PO {l.customer_po_number}</div>
                  </td>
                  <td>
                    {l.store}
                    <div className="note">{l.brand}</div>
                  </td>
                  <td>{l.frame}</td>
                  <td className="num">{l.quantity}</td>
                  <td className="num">{money(l.revenue)}</td>
                  <td className="num">{money(l.store_cost)}</td>
                  <td className="num">{money(l.profit)}</td>
                  <td className="num">{money(l.store_payout)}</td>
                  <td className="num">{money(l.owner_share)}</td>
                  <td className="num">{money(l.partner_share)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>No sales match these filters.</Empty>
        )}
      </div>
    </>
  );
}
