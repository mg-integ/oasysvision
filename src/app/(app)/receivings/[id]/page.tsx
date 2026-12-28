import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, PageHead, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { money } from "@/lib/money";
import { createInvoice, ship } from "../../order-actions";
import { ReceivedLines } from "./received-lines";

type Line = {
  id: string;
  quantity: number;
  list_cost: string | null;
  net_unit_cost: string | null;
  net_amount: string | null;
  brand_po_lines: { frames: { model: string; color: string | null; size: string | null; upc: string | null } | null } | null;
};

export default async function ReceivingPage({ params, searchParams }: PageProps<"/receivings/[id]">) {
  const { id } = await params;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: r }, { data: linesRaw }, { data: rec }] = await Promise.all([
    supabase.from("v_receivings").select("*").eq("id", id).single(),
    supabase
      .from("receiving_lines")
      .select("id, quantity, list_cost::text, net_unit_cost::text, net_amount::text, brand_po_lines(frames(model, color, size, upc))")
      .eq("receiving_id", id)
      .order("created_at")
      .order("id"),
    supabase.from("receivings").select("brand_bill_id, documents(id, file_name)").eq("id", id).maybeSingle(),
  ]);
  if (!r) notFound();
  const lines = (linesRaw ?? []) as unknown as Line[];
  const doc = rec?.documents as unknown as { id: string; file_name: string } | null | undefined;

  return (
    <>
      <PageHead
        back={{ href: "/receivings", label: "Shipments" }}
        title={`Shipment of ${date(r.received_on)}`}
        status={
          r.invoice_id ? <Badge value="paid" text="Invoiced" /> : <Badge value="warn" text={r.shipment_id ? "To invoice" : "To ship"} />
        }
        sub={
          <>
            {r.brand} through {r.store}
            {rec?.brand_bill_id ? (
              <>
                {" "}
                · brand invoice <Link href={`/bills/${rec.brand_bill_id}`}>{r.brand_invoice_number || "bill"}</Link>
              </>
            ) : (
              r.brand_invoice_number && ` · brand invoice ${r.brand_invoice_number}`
            )}
            {doc && (
              <>
                {" "}
                · <Link href={`/files/${doc.id}`}>{doc.file_name}</Link>
              </>
            )}{" "}
            ·{" "}
            <Link href={`/brand-pos/${r.brand_po_id}`}>{r.our_po_number}</Link> for{" "}
            <Link href={`/orders/${r.customer_po_id}`}>
              {r.customer} PO {r.customer_po_number}
            </Link>
          </>
        }
      >
        {canDelete && (
          <DeleteButton kind="shipment" id={id} name={`Shipment of ${date(r.received_on)}`} after={`/brand-pos/${r.brand_po_id}`} />
        )}
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="card">
        <ReceivedLines
          brandPoId={r.brand_po_id}
          here={`/receivings/${id}`}
          canUndo={canDelete}
          lines={lines.map((l) => {
            const f = l.brand_po_lines?.frames;
            return {
              id: l.id,
              frame: [f?.model, f?.color, f?.size].filter(Boolean).join(" "),
              upc: f?.upc ?? null,
              quantity: l.quantity,
              invoice: r.invoice_id ? { id: r.invoice_id, number: r.invoice_number } : null,
              price: l.list_cost ? money(l.list_cost) : "",
              cost: l.net_amount ? money(l.net_amount) : l.net_unit_cost ? money(l.net_unit_cost) + " each" : "",
            };
          })}
        />
        <p className="note" style={{ marginTop: 14 }}>
          Brand invoice shipping {money(r.brand_invoice_shipping)} and tax {money(r.brand_invoice_tax)}: recorded for reference; the store
          absorbs them.
        </p>
      </div>

      <div className="grid2">
        <div className="card">
          <CardHead title="Ship to the customer" />
          {r.shipment_id ? (
            <p>
              Shipped {date(r.shipped_on)} {r.carrier && `by ${r.carrier}`} {r.tracking_number && `· tracking ${r.tracking_number}`}
            </p>
          ) : (
            <form action={ship} className="form">
              <input type="hidden" name="receiving_id" value={id} />
              <div className="row">
                <label>
                  Ship date
                  <input type="date" name="shipped_on" defaultValue={todayISO()} required />
                </label>
                <label>
                  Carrier
                  <input name="carrier" />
                </label>
                <label>
                  Tracking number
                  <input name="tracking_number" />
                </label>
              </div>
              <div>
                <SubmitButton>Mark shipped</SubmitButton>
              </div>
            </form>
          )}
        </div>
        <div className="card">
          <CardHead title="Invoice what shipped" />
          {r.invoice_id ? (
            <p>
              Invoiced: <Link href={`/invoices/${r.invoice_id}`}>{r.invoice_number}</Link>
            </p>
          ) : !r.shipment_id ? (
            <p className="note">Mark it shipped first.</p>
          ) : (
            <form action={createInvoice} className="form">
              <input type="hidden" name="receiving_id" value={id} />
              <p className="note">
                Prices are the brand invoice price less the customer&apos;s discount, plus our profit, using the brand PO&apos;s pricing
                (change it on the brand PO until this is invoiced). 30-day terms. No sales tax. Shipping is billed to the customer and is not profit.
              </p>
              <div className="row">
                <label>
                  Invoice date
                  <input type="date" name="invoice_date" defaultValue={todayISO()} required />
                </label>
                <label>
                  Shipping billed $
                  <input name="shipping_amount" className="amt" inputMode="decimal" defaultValue="0.00" />
                </label>
              </div>
              <label>
                Notes on the invoice
                <input name="notes" />
              </label>
              <div>
                <SubmitButton>Issue invoice</SubmitButton>
              </div>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
