import { notFound } from "next/navigation";
import { ActiveButton } from "@/components/active-button";
import { CapsTable } from "@/components/caps-table";
import { DeleteButton } from "@/components/delete-button";
import { AddAccountForm, DiscountTable } from "@/components/discount-table";
import { Flash } from "@/components/flash";
import { Modal } from "@/components/modal";
import { PickList } from "@/components/pick-list";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, PageHead, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { capPeriod, capUsage } from "@/lib/caps-data";
import { createClient } from "@/lib/supabase/server";
import { saveBrandProfit } from "../../flow-actions";
import { addFrame, saveBrand } from "../../record-actions";

type Account = {
  id: string;
  store_id: string;
  account_number: string;
  brand_discount_pct: string;
  customer_discount_pct: string;
  stores: { name: string } | null;
};

export default async function BrandPage({ params, searchParams }: PageProps<"/brands/[id]">) {
  const { id } = await params;
  const here = `/brands/${id}`;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: brand }, { data: frames }, { data: accountsRaw }, { data: manufacturers }, { data: stores }] = await Promise.all([
    supabase.from("brands").select("*, profit_value::text").eq("id", id).single(),
    supabase.from("frames").select("*").eq("brand_id", id).order("model"),
    supabase
      .from("store_brand_accounts")
      .select("id, store_id, account_number, brand_discount_pct::text, customer_discount_pct::text, stores(name)")
      .eq("brand_id", id),
    supabase.from("manufacturers").select("id, name, active").order("name"),
    supabase.from("stores").select("id, name").eq("active", true).order("name"),
  ]);
  if (!brand) notFound();
  const [{ period, name }, caps] = await Promise.all([capPeriod(supabase, todayISO()), capUsage(supabase, todayISO(), { brand_id: id })]);
  const manufacturer = manufacturers?.find((m) => m.id === brand.manufacturer_id);
  const accounts = ((accountsRaw ?? []) as unknown as Account[]).sort((a, b) =>
    (a.stores?.name ?? "").localeCompare(b.stores?.name ?? ""),
  );
  const invCols = (brand.invoice_columns ?? {}) as { upc?: string; quantity?: string; price?: string; net?: string };

  return (
    <>
      <PageHead
        back={{ href: "/brands", label: "Brands and frames" }}
        title={brand.name}
        sub={[manufacturer?.name, brand.payment_terms, brand.minimums, brand.return_policy].filter(Boolean).join(" · ")}
        status={!brand.active && <Badge value="warn" text="Inactive" />}
      >
        <ActiveButton kind="brand" id={id} active={brand.active} here={here} />
        {canDelete && <DeleteButton kind="brand" id={id} name={`Brand ${brand.name}`} after="/brands" />}
      </PageHead>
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
      </div>

      <div className="card">
        <CardHead
          title={`${brand.name} discounts by store`}
          note={`For each store: the discount ${brand.name} gives us and the one we give the customer. New POs start with these. Changing a discount on a PO updates it here too.`}
        >
          <Modal secondary trigger="Add store" title={`Add a store account for ${brand.name}`}>
            <AddAccountForm fixed={{ name: "brand_id", id }} choices={stores ?? []} here={here} />
          </Modal>
        </CardHead>
        <DiscountTable
          of="Store"
          here={here}
          rows={accounts.map((a) => ({
            id: a.id,
            name: a.stores?.name ?? "",
            href: `/stores/${a.store_id}`,
            account: a.account_number,
            brandPct: a.brand_discount_pct,
            customerPct: a.customer_discount_pct,
          }))}
        />
      </div>

      {caps.length > 0 && (
        <div className="card">
          <CardHead title="Ordering caps" note={`Pieces of ${brand.name} per ${period} we may order through each store.`} />
          <CapsTable rows={caps} by="brand" only here={here} name={name} />
        </div>
      )}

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
        <PickList
          kind="frame"
          columns={["Model", "Color", "Size", "Collection", "UPC"].map((label) => ({ label }))}
          rows={(frames ?? []).map((f) => {
            const cells = [f.model, f.color, f.size, f.collection, f.upc];
            return {
              id: f.id,
              name: [f.model, f.color, f.size].filter(Boolean).join(" "),
              active: f.active,
              search: cells.filter(Boolean).join(" "),
              cells,
            };
          })}
        />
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
              Manufacturer
              <select name="manufacturer_id" defaultValue={brand.manufacturer_id ?? ""}>
                <option value="">None</option>
                {manufacturers
                  ?.filter((m) => m.active || m.id === brand.manufacturer_id)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Payment terms
              <input name="payment_terms" defaultValue={brand.payment_terms ?? ""} placeholder="Net 30, 60, 90" />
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
