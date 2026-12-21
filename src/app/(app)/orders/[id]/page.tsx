import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { Badge, Empty, PageHead, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date, label } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { addCustomerPoLine, createBrandPo } from "../../order-actions";

type Line = {
  id: string;
  quantity: number;
  store_id: string;
  payout_method: string;
  payout_rate_pct: string | null;
  payout_flat_amount: string | null;
  rebate_share_pct: string;
  owner_pct: string;
  partner_pct: string;
  frames: { model: string; color: string | null; size: string | null; brand_id: string; brands: { name: string } | null } | null;
  stores: { name: string } | null;
  // One customer PO line has at most one brand PO line.
  brand_po_lines: { brand_po_id: string; qty_received: number; brand_pos: { our_po_number: string } | null } | null;
};

export default async function OrderPage({ params, searchParams }: PageProps<"/orders/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: po }, { data: linesRaw }, { data: brandPos }, { data: invoices }, { data: accounts }, { data: frames }, { data: stores }] =
    await Promise.all([
      supabase.from("customer_pos").select("*, markup_pct::text, customers(company_name)").eq("id", id).single(),
      supabase
        .from("customer_po_lines")
        .select(
          "id, quantity, store_id, payout_method, payout_rate_pct::text, payout_flat_amount::text, rebate_share_pct::text, owner_pct::text, partner_pct::text, frames(model, color, size, brand_id, brands(name)), stores(name), brand_po_lines(brand_po_id, qty_received, brand_pos(our_po_number))",
        )
        .eq("customer_po_id", id)
        .order("created_at"),
      supabase.from("v_brand_pos").select("*").eq("customer_po_id", id).order("our_po_number"),
      supabase.from("v_invoices").select("*").eq("customer_po_id", id).order("invoice_number"),
      supabase.from("store_brand_accounts").select("id, store_id, brand_id, account_number").eq("active", true),
      supabase.from("frames").select("id, model, color, size, brands(name)").eq("active", true).order("model"),
      supabase.from("stores").select("id, name").eq("active", true).order("name"),
    ]);
  if (!po) notFound();
  const lines = (linesRaw ?? []) as unknown as Line[];

  // Lines not yet on a brand PO, grouped by store and brand: one brand PO each.
  const open = lines.filter((l) => !l.brand_po_lines);
  const groups = new Map<string, { storeId: string; brandId: string; store: string; brand: string; lines: Line[] }>();
  for (const l of open) {
    const key = `${l.store_id}|${l.frames?.brand_id}`;
    if (!groups.has(key))
      groups.set(key, { storeId: l.store_id, brandId: l.frames!.brand_id, store: l.stores?.name ?? "", brand: l.frames?.brands?.name ?? "", lines: [] });
    groups.get(key)!.lines.push(l);
  }
  const frameName = (l: Line) => [l.frames?.brands?.name, l.frames?.model, l.frames?.color, l.frames?.size].filter(Boolean).join(" ");
  const customer = (po.customers as unknown as { company_name: string } | null)?.company_name;

  return (
    <>
      <PageHead
        title={`Customer PO ${po.po_number}`}
        sub={
          <>
            {customer} · dated {date(po.po_date)} · ship to {po.ship_to_state} · saved markup {pct(po.markup_pct)}
          </>
        }
      />
      <Flash searchParams={searchParams} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Lines</h2>
        <table>
          <thead>
            <tr>
              <th>Frame</th>
              <th className="num">Qty</th>
              <th>Store</th>
              <th>Saved payout</th>
              <th>Saved split</th>
              <th>Brand PO</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>{frameName(l)}</td>
                <td className="num">{l.quantity}</td>
                <td>{l.stores?.name}</td>
                <td>
                  {l.payout_method === "flat_per_frame" ? money(l.payout_flat_amount) : pct(l.payout_rate_pct)} {label(l.payout_method)}
                  <div className="note">Rebate share {pct(l.rebate_share_pct)}</div>
                </td>
                <td>
                  Owner {pct(l.owner_pct)} / Partner {pct(l.partner_pct)}
                </td>
                <td>
                  {l.brand_po_lines ? (
                    <Link href={`/brand-pos/${l.brand_po_lines.brand_po_id}`}>{l.brand_po_lines.brand_pos?.our_po_number}</Link>
                  ) : (
                    <span className="badge warn">Not placed</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <details>
          <summary>Add a line</summary>
          <form action={addCustomerPoLine} className="row">
            <input type="hidden" name="customer_po_id" value={id} />
            <label>
              Frame
              <select name="frame_id" required>
                {frames?.map((f) => (
                  <option key={f.id} value={f.id}>
                    {[(f.brands as unknown as { name: string } | null)?.name, f.model, f.color, f.size].filter(Boolean).join(" ")}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ flex: "0 0 100px" }}>
              Qty
              <input name="quantity" type="number" min={1} required />
            </label>
            <label>
              Store
              <select name="store_id" required>
                {stores?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <button>Add line</button>
            </div>
          </form>
        </details>
      </div>

      {[...groups.values()].map((g) => {
        const account = accounts?.find((a) => a.store_id === g.storeId && a.brand_id === g.brandId);
        return (
          <div className="card" key={`${g.storeId}|${g.brandId}`}>
            <h2 style={{ marginTop: 0 }}>
              Create brand PO: {g.brand} through {g.store}
            </h2>
            {!account ? (
              <p className="flash error">
                {g.store} has no {g.brand} account. <Link href={`/stores/${g.storeId}`}>Add it on the store page.</Link>
              </p>
            ) : (
              <form action={createBrandPo} className="form">
                <input type="hidden" name="customer_po_id" value={id} />
                <input type="hidden" name="store_brand_account_id" value={account.id} />
                <p className="note">
                  Account {account.account_number}. Type each list cost from the store&apos;s brand PO. The discount is filled by the rules in
                  force on the brand PO date; override it only to match the brand PO, with a note.
                </p>
                <div className="row">
                  <label>
                    Brand PO date
                    <input type="date" name="po_date" defaultValue={todayISO()} required />
                  </label>
                  <label>
                    Store&apos;s PO number with the brand
                    <input name="store_po_number" />
                  </label>
                  <label>
                    Notes
                    <input name="notes" />
                  </label>
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>Frame</th>
                      <th className="num">Qty</th>
                      <th>List cost $</th>
                      <th>Override discount % (optional)</th>
                      <th>Override note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.lines.map((l) => (
                      <tr key={l.id}>
                        <td>
                          <input type="hidden" name="line" value={l.id} />
                          {frameName(l)}
                        </td>
                        <td className="num">{l.quantity}</td>
                        <td>
                          <input className="amt" name={`list_cost_${l.id}`} inputMode="decimal" required />
                        </td>
                        <td>
                          <input className="amt" name={`override_${l.id}`} inputMode="decimal" />
                        </td>
                        <td>
                          <input name={`override_note_${l.id}`} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div>
                  <button>Create brand PO</button>
                </div>
              </form>
            )}
          </div>
        );
      })}

      <div className="grid2">
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Brand POs</h2>
          {brandPos?.length ? (
            <table>
              <thead>
                <tr>
                  <th>Our PO</th>
                  <th>Store</th>
                  <th>Status</th>
                  <th className="num">Received</th>
                  <th className="num">Back order</th>
                </tr>
              </thead>
              <tbody>
                {brandPos.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <Link href={`/brand-pos/${b.id}`}>{b.our_po_number}</Link>
                      {b.store_po_number && <div className="note">Store PO {b.store_po_number}</div>}
                    </td>
                    <td>
                      {b.store}
                      <div className="note">{b.brand}</div>
                    </td>
                    <td>
                      <Badge value={b.status} />
                    </td>
                    <td className="num">
                      {b.qty_received} / {b.qty_ordered}
                    </td>
                    <td className="num">{b.qty_back_ordered}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No brand POs yet.</Empty>
          )}
        </div>
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Invoices</h2>
          {invoices?.length ? (
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Date</th>
                  <th className="num">Total</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link> <Badge value={i.status} />
                    </td>
                    <td>{date(i.invoice_date)}</td>
                    <td className="num">{money(i.total)}</td>
                    <td className="num">{money(i.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No invoices yet. Each pickup is invoiced once it ships.</Empty>
          )}
        </div>
      </div>
    </>
  );
}
