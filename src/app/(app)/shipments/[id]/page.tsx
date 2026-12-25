import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { MethodPicker } from "@/components/method-picker";
import { SubmitButton } from "@/components/submit-button";
import { CardHead, PageHead, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { updateShipment } from "../../shipment-actions";

export const metadata = { title: "Shipment" };

type OnShipment = {
  id: string;
  number: string;
  date: string;
  customer_po_id: string;
  customer_po_number: string;
  quantity: number;
  ship_to_address: string | null;
  ship_to_state: string;
};

export default async function ShipmentPage({ params, searchParams }: PageProps<"/shipments/[id]">) {
  const { id } = await params;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: s }, { data: methods }] = await Promise.all([
    supabase.from("v_customer_shipments").select("*").eq("id", id).maybeSingle(),
    supabase.from("shipping_methods").select("id, name").order("name"),
  ]);
  if (!s) notFound();
  const invoices = s.invoices as OnShipment[];

  return (
    <>
      <PageHead
        back={{ href: "/shipments?show=shipped", label: "Shipments" }}
        title={`Shipment ${s.shipment_number}`}
        sub={
          <>
            <Link href={`/customers/${s.customer_id}`}>{s.customer}</Link> · {s.quantity} {s.quantity === 1 ? "frame" : "frames"}
          </>
        }
      >
        {canDelete && (
          <DeleteButton kind="customer_shipment" id={id} name={`Shipment ${s.shipment_number}`} after="/shipments?show=shipped" />
        )}
      </PageHead>
      <Flash searchParams={searchParams} />

      <div className="card">
        <CardHead title="Shipping details" />
        <form action={updateShipment} className="form" key={`${s.shipping_method}|${s.tracking_number}|${s.shipped_on}|${s.notes}`}>
          <input type="hidden" name="id" value={id} />
          <div className="row">
            <MethodPicker methods={methods ?? []} initial={s.shipping_method} />
            <label>
              Tracking number
              <input name="tracking_number" defaultValue={s.tracking_number ?? ""} />
            </label>
            <label>
              Ship date
              <input type="date" name="shipped_on" defaultValue={s.shipped_on} required />
            </label>
            <label>
              Notes
              <input name="notes" defaultValue={s.notes ?? ""} />
            </label>
          </div>
          <div>
            <SubmitButton>Save</SubmitButton>
          </div>
        </form>
      </div>

      <div className="card">
        <CardHead title="Invoices on this shipment" />
        <Table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Customer PO</th>
              <th>Date</th>
              <th>Ship to</th>
              <th className="num">Frames</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((i) => (
              <tr key={i.id}>
                <td>
                  <Link href={`/invoices/${i.id}`}>{i.number}</Link>
                </td>
                <td>
                  <Link href={`/orders/${i.customer_po_id}`}>{i.customer_po_number}</Link>
                </td>
                <td className="date">{date(i.date)}</td>
                <td>{i.ship_to_address ?? i.ship_to_state}</td>
                <td className="num">{i.quantity}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </>
  );
}
