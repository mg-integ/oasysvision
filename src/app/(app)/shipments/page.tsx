import Link from "next/link";
import { Flash } from "@/components/flash";
import { Empty, PageHead, todayISO, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { NewShipment } from "./new-shipment";

export const metadata = { title: "Shipments" };

export default async function ShipmentsPage({ searchParams }: PageProps<"/shipments">) {
  const sp = await searchParams;
  const shipped = sp.show === "shipped";
  return (
    <>
      <PageHead title="Shipments" sub="Put one or more invoices on a shipment to the customer." />
      <Flash searchParams={searchParams} />
      <div className="tabs">
        <Link href="/shipments" className={shipped ? "" : "on"}>
          Invoices to ship
        </Link>
        <Link href="/shipments?show=shipped" className={shipped ? "on" : ""}>
          Shipped
        </Link>
      </div>
      {shipped ? <Shipped /> : <ToShip preselect={typeof sp.invoice === "string" ? sp.invoice : null} />}
    </>
  );
}

async function ToShip({ preselect }: { preselect: string | null }) {
  const supabase = await createClient();
  const [{ data: invoices }, { data: methods }] = await Promise.all([
    supabase.from("v_invoices_to_ship").select("*").order("customer").order("invoice_date", { ascending: false }).order("invoice_number").limit(500),
    supabase.from("shipping_methods").select("id, name").order("name"),
  ]);
  if (!invoices?.length)
    return (
      <div className="card">
        <Empty>
          No invoices waiting to ship. <Link href="/shipments?show=shipped">See what has shipped</Link>
        </Empty>
      </div>
    );
  // Next keeps a page's form filled in after leaving it. Starting over when the list changes makes sure one
  // shipment's tracking number is never left in the form for the next.
  const key = [preselect, ...invoices.map((i) => i.id)].join();
  return <NewShipment key={key} invoices={invoices} methods={methods ?? []} preselect={preselect} today={todayISO()} />;
}

async function Shipped() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("v_customer_shipments")
    .select("*")
    .order("shipped_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(300);
  return (
    <div className="card">
      {data?.length ? (
        <Table>
          <thead>
            <tr>
              <th>Shipment</th>
              <th>Customer</th>
              <th>Invoices</th>
              <th>Shipped</th>
              <th>Method</th>
              <th>Tracking number</th>
              <th className="num">Frames</th>
            </tr>
          </thead>
          <tbody>
            {data.map((s) => (
              <tr key={s.id}>
                <td>
                  <Link href={`/shipments/${s.id}`}>{s.shipment_number}</Link>
                </td>
                <td>{s.customer}</td>
                <td>
                  {(s.invoices as { id: string; number: string }[]).map((i) => (
                    <div key={i.id}>
                      <Link href={`/invoices/${i.id}`}>{i.number}</Link>
                    </div>
                  ))}
                </td>
                <td className="date">{date(s.shipped_on)}</td>
                <td>{s.shipping_method}</td>
                <td>{s.tracking_number ?? <Link href={`/shipments/${s.id}`}>Add tracking</Link>}</td>
                <td className="num">{s.quantity}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Empty>Nothing shipped yet.</Empty>
      )}
    </div>
  );
}
