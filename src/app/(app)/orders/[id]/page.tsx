import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, Empty, InvoiceBadge, PageHead, Table, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import type { PoCap } from "@/lib/caps";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money, pct } from "@/lib/money";
import { brandPoTotal, customerPoTotal } from "@/lib/po-totals";
import { createMissingBrandPos } from "../../delete-actions";

export default async function OrderPage({ params, searchParams }: PageProps<"/orders/[id]">) {
  const { id } = await params;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: po }, { data: brandPos }, { data: invoices }, { data: poLines }] = await Promise.all([
    supabase.from("customer_pos").select("*, customers(company_name), stores(name), documents(id, file_name)").eq("id", id).single(),
    supabase.from("v_brand_pos").select("*").eq("customer_po_id", id).order("our_po_number"),
    supabase.from("v_invoices").select("*").eq("customer_po_id", id).order("invoice_number"),
    supabase.from("customer_po_lines").select("quantity, brand_po_lines(id, qty_closed)").eq("customer_po_id", id),
  ]);
  if (!po) notFound();
  const { data: capRows } = await supabase.rpc("ov_brand_po_caps", { p_ids: (brandPos ?? []).map((b) => b.id), p_on: todayISO() });
  const held = new Map(((capRows ?? []) as PoCap[]).filter((c) => c.over_by > 0 && !c.override_note).map((c) => [c.brand_po_id, c.over_by]));
  const customer = (po.customers as unknown as { company_name: string } | null)?.company_name;
  const store = (po.stores as unknown as { name: string } | null)?.name;
  const doc = po.documents as unknown as { id: string; file_name: string } | null;

  // Frames whose brand PO was deleted (or never made). One brand PO line per order line, so this is an object or null.
  const loose = (poLines ?? [])
    .filter((l) => (Array.isArray(l.brand_po_lines) ? l.brand_po_lines.length === 0 : !l.brand_po_lines))
    .reduce((s, l) => s + l.quantity, 0);

  const total = customerPoTotal(poLines ?? []);

  return (
    <>
      <PageHead
        back={{ href: "/orders", label: "Customer POs" }}
        title={`Customer PO ${po.po_number}`}
        sub={
          <>
            {customer} · {total} frame{total === 1 ? "" : "s"} · dated {date(po.po_date)} · ship to {po.ship_to_state}
            {store && <> · through {store}</>}
            {doc && (
              <>
                {" "}
                · <Link href={`/files/${doc.id}`}>{doc.file_name}</Link>
              </>
            )}
          </>
        }
      >
        {canDelete && <DeleteButton kind="customer_po" id={id} name={`Customer PO ${po.po_number}`} after="/orders" />}
      </PageHead>
      <Flash searchParams={searchParams} />

      <div className="card">
        <CardHead title="Brand POs" note="One per brand. Download the file, send it to the brand, then mark it submitted.">
          {loose > 0 && (
            <form action={createMissingBrandPos}>
              <input type="hidden" name="customer_po_id" value={id} />
              <SubmitButton className="secondary">
                Create brand POs for {loose} frame{loose === 1 ? "" : "s"} without one
              </SubmitButton>
            </form>
          )}
        </CardHead>
        {brandPos?.length ? (
          <Table>
            <thead>
              <tr>
                <th>Our PO</th>
                <th>Brand</th>
                <th>Status</th>
                <th className="num">Shipped</th>
                <th className="num">Still open</th>
                <th>Pricing</th>
                <th>File</th>
              </tr>
            </thead>
            <tbody>
              {brandPos.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link href={`/brand-pos/${b.id}`}>{b.our_po_number}</Link>
                  </td>
                  <td>{b.brand}</td>
                  <td>
                    {held.has(b.id) ? <Badge value="bad" text={`Over cap by ${held.get(b.id)}`} /> : <Badge value={b.status} />}
                  </td>
                  <td className="num">
                    {b.qty_received} of {brandPoTotal(b)}
                  </td>
                  <td className="num">{b.qty_back_ordered}</td>
                  <td className="note">
                    {b.brand_discount_pct !== null ? (
                      <>
                        We get {pct(b.brand_discount_pct)}, customer gets {pct(b.customer_discount_pct)}, profit{" "}
                        {b.profit_type === "per_frame" ? `${money(b.profit_value)}/frame` : pct(b.profit_value)}
                      </>
                    ) : (
                      "Typed list costs"
                    )}
                  </td>
                  <td>{b.file_name && <a href={`/brand-pos/${b.id}/file`}>{b.file_name}</a>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>No brand POs.</Empty>
        )}
      </div>

      <div className="card">
        <CardHead title="Invoices" />
        {invoices?.length ? (
          <Table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Date</th>
                <th>Due</th>
                <th>Status</th>
                <th className="num">Total</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td>
                    <Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link>
                  </td>
                  <td>{date(i.invoice_date)}</td>
                  <td>{date(i.due_date)}</td>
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
          <Empty>Nothing invoiced yet. Invoices are made when items arrive and ship.</Empty>
        )}
      </div>
    </>
  );
}
