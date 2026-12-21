import { notFound } from "next/navigation";
import { Flash } from "@/components/flash";
import { EndTermsForm, TermDates } from "@/components/terms";
import { Empty, PageHead } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/format";
import { pct } from "@/lib/money";
import { addDiscountRule, addFrame, saveBrand } from "../../record-actions";

type Account = { id: string; account_number: string; stores: { name: string } | null };

export default async function BrandPage({ params, searchParams }: PageProps<"/brands/[id]">) {
  const { id } = await params;
  const here = `/brands/${id}`;
  const supabase = await createClient();
  const [{ data: brand }, { data: frames }, { data: rules }, { data: accountsRaw }] = await Promise.all([
    supabase.from("brands").select("*").eq("id", id).single(),
    supabase.from("frames").select("*").eq("brand_id", id).order("model"),
    supabase
      .from("discount_rules")
      .select("id, rule_type, name, collection, min_quantity, discount_pct::text, stack_order, starts_on, ends_on, active, note, store_brand_account_id")
      .eq("brand_id", id)
      .order("stack_order")
      .order("starts_on", { ascending: false }),
    supabase.from("store_brand_accounts").select("id, account_number, stores(name)").eq("brand_id", id),
  ]);
  if (!brand) notFound();
  const accounts = (accountsRaw ?? []) as unknown as Account[];
  const accountName = (aid: string | null) => {
    const a = accounts.find((x) => x.id === aid);
    return a ? `${a.stores?.name} (${a.account_number})` : "All store accounts";
  };

  return (
    <>
      <PageHead title={brand.name} sub={[brand.payment_terms, brand.minimums, brand.return_policy].filter(Boolean).join(" · ")} />
      <Flash searchParams={searchParams} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Discount rules</h2>
        <p className="note">
          Rules in force on the brand PO date fill each line&apos;s discount. Matching rules apply one after another in stack order
          (20% then 10% off $100 = $72). Volume minimums count every frame on the brand PO. Past POs keep the discount saved on them.
        </p>
        {rules?.length ? (
          <table>
            <thead>
              <tr>
                <th className="num">Order</th>
                <th>Rule</th>
                <th>Type</th>
                <th>Applies to</th>
                <th className="num">Discount</th>
                <th>Dates</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className="num">{r.stack_order}</td>
                  <td>
                    {r.name}
                    {r.note && <div className="note">{r.note}</div>}
                  </td>
                  <td>{label(r.rule_type)}</td>
                  <td>
                    {accountName(r.store_brand_account_id)}
                    {r.collection && <div className="note">Collection: {r.collection}</div>}
                    {r.min_quantity && <div className="note">{r.min_quantity}+ frames on the PO</div>}
                  </td>
                  <td className="num">{pct(r.discount_pct)}</td>
                  <td>
                    <TermDates startsOn={r.starts_on} endsOn={r.ends_on} />
                    <div>
                      <EndTermsForm table="discount_rules" id={r.id} back={here} endsOn={r.ends_on} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No discount rules yet.</Empty>
        )}
        <details>
          <summary>Add a discount rule</summary>
          <form action={addDiscountRule} className="form">
            <input type="hidden" name="brand_id" value={id} />
            <input type="hidden" name="back" value={here} />
            <div className="row">
              <label>
                Name
                <input name="name" required />
              </label>
              <label>
                Type
                <select name="rule_type">
                  <option value="store_account">Store account</option>
                  <option value="volume">Volume</option>
                  <option value="collection">Collection</option>
                  <option value="promotion">Promotion</option>
                </select>
              </label>
              <label>
                Discount %
                <input name="discount_pct" inputMode="decimal" required />
              </label>
              <label>
                Stack order
                <input name="stack_order" type="number" min={1} defaultValue={1} />
              </label>
            </div>
            <div className="row">
              <label>
                Store account (required for store account rules)
                <select name="store_brand_account_id" defaultValue="">
                  <option value="">All store accounts</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.stores?.name} ({a.account_number})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Collection (collection rules)
                <input name="collection" />
              </label>
              <label>
                Minimum frames on the PO (volume rules)
                <input name="min_quantity" type="number" min={1} />
              </label>
            </div>
            <div className="row">
              <label>
                Starts
                <input type="date" name="starts_on" required />
              </label>
              <label>
                Ends (optional)
                <input type="date" name="ends_on" />
              </label>
              <label>
                Note
                <input name="note" />
              </label>
            </div>
            <div>
              <button>Add rule</button>
            </div>
          </form>
        </details>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Frames</h2>
        <p className="note">Frames carry no price: the list cost is typed from each brand PO.</p>
        {frames?.length ? (
          <table>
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
          </table>
        ) : (
          <Empty>No frames yet.</Empty>
        )}
        <form action={addFrame} className="row" style={{ marginTop: 12 }}>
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
            <button>Add frame</button>
          </div>
        </form>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Brand terms</h2>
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
            <button>Save brand</button>
          </div>
        </form>
      </div>
    </>
  );
}
