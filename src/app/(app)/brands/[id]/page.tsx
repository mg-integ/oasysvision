import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { CardHead, Empty, PageHead, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { saveBrandProfit } from "../../flow-actions";
import { addFrame, saveBrand } from "../../record-actions";

type Account = { id: string; store_id: string; account_number: string; stores: { name: string } | null };

export default async function BrandPage({ params, searchParams }: PageProps<"/brands/[id]">) {
  const { id } = await params;
  const here = `/brands/${id}`;
  const supabase = await createClient();
  const [{ data: brand }, { data: frames }, { data: accountsRaw }] = await Promise.all([
    supabase.from("brands").select("*, profit_value::text").eq("id", id).single(),
    supabase.from("frames").select("*").eq("brand_id", id).order("model"),
    supabase.from("store_brand_accounts").select("id, store_id, account_number, stores(name)").eq("brand_id", id),
  ]);
  if (!brand) notFound();
  const accounts = (accountsRaw ?? []) as unknown as Account[];
  const invCols = (brand.invoice_columns ?? {}) as { upc?: string; quantity?: string; price?: string; net?: string };

  return (
    <>
      <PageHead
        back={{ href: "/brands", label: "Brands and frames" }}
        title={brand.name}
        sub={[brand.payment_terms, brand.minimums, brand.return_policy].filter(Boolean).join(" · ")}
      />
      <Flash searchParams={searchParams} />

      <div className="card">
        <CardHead
          title={`Our profit on ${brand.name}`}
          note={
            <>
              Added on top of the customer&apos;s discounted price: a percent (usually 5%) or dollars per frame. Each brand PO copies it
              when it is made and can be changed on that PO until it is invoiced.
            </>
          }
        />
        <form action={saveBrandProfit} className="form">
          <input type="hidden" name="id" value={id} />
          <div className="row">
            <label>
              Profit as
              <select name="profit_type" defaultValue={brand.profit_type}>
                <option value="pct">Percent of the customer&apos;s price</option>
                <option value="per_frame">Dollars per frame</option>
              </select>
            </label>
            <label>
              Profit (% or $)
              <input name="profit_value" inputMode="decimal" defaultValue={Number(brand.profit_value).toString()} required />
            </label>
          </div>
          <h3>Reading {brand.name}&apos;s invoices</h3>
          <p className="note">
            PDF invoices are read line by line. For Excel or CSV invoices, give the column names if the app doesn&apos;t find them by itself
            (leave blank to let it guess).
          </p>
          <div className="row">
            <label>
              UPC column
              <input name="inv_upc" defaultValue={invCols.upc ?? ""} />
            </label>
            <label>
              Quantity column
              <input name="inv_quantity" defaultValue={invCols.quantity ?? ""} />
            </label>
            <label>
              Price per frame column
              <input name="inv_price" defaultValue={invCols.price ?? ""} />
            </label>
            <label>
              Net amount column
              <input name="inv_net" defaultValue={invCols.net ?? ""} />
            </label>
          </div>
          <div>
            <SubmitButton>Save</SubmitButton>
          </div>
        </form>
        <p className="note" style={{ marginTop: 16 }}>
          The discounts (what {brand.name} gives us and what we give the customer) are set per store, on each store&apos;s page:{" "}
          {accounts.length
            ? accounts.map((a, i) => (
                <span key={a.id}>
                  {i > 0 && ", "}
                  <Link href={`/stores/${a.store_id}`}>{a.stores?.name}</Link>
                </span>
              ))
            : "no stores yet"}
          .
        </p>
      </div>

      <div className="card">
        <CardHead title="Frames" note="Frames carry no price: the list cost is typed from each brand PO.">
          <Modal secondary trigger="Add frame" title="Add a frame">
            <form action={addFrame} className="form">
              <input type="hidden" name="brand_id" value={id} />
              <input type="hidden" name="back" value={here} />
              <label>
                Model
                <input name="model" required />
              </label>
              <label>
                Color
                <input name="color" />
              </label>
              <label>
                Size
                <input name="size" />
              </label>
              <label>
                Collection
                <input name="collection" />
              </label>
              <label>
                UPC
                <input name="upc" />
              </label>
              <div>
                <SubmitButton>Add frame</SubmitButton>
              </div>
            </form>
          </Modal>
        </CardHead>
        {frames?.length ? (
          <Table>
            <thead>
              <tr>
                <th>Model</th>
                <th>Color</th>
                <th>Size</th>
                <th>Collection</th>
                <th>UPC</th>
              </tr>
            </thead>
            <tbody>
              {frames.map((f) => (
                <tr key={f.id}>
                  <td>{f.model}</td>
                  <td>{f.color}</td>
                  <td>{f.size}</td>
                  <td>{f.collection}</td>
                  <td>{f.upc}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>No frames yet.</Empty>
        )}
      </div>

      <div className="card">
        <CardHead title="Brand terms" />
        <form action={saveBrand} className="form">
          <input type="hidden" name="id" value={id} />
          <div className="row">
            <label>
              Name
              <input name="name" defaultValue={brand.name} required />
            </label>
            <label>
              Payment terms
              <input name="payment_terms" defaultValue={brand.payment_terms ?? ""} />
            </label>
            <label>
              Minimums
              <input name="minimums" defaultValue={brand.minimums ?? ""} />
            </label>
          </div>
          <label>
            Return policy
            <input name="return_policy" defaultValue={brand.return_policy ?? ""} />
          </label>
          <label>
            Notes
            <textarea name="notes" defaultValue={brand.notes ?? ""} />
          </label>
          <div>
            <SubmitButton>Save brand</SubmitButton>
          </div>
        </form>
      </div>
    </>
  );
}
