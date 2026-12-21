import { Flash } from "@/components/flash";
import { PageHead, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { createCustomerPo } from "../../order-actions";
import { OrderLines } from "./order-lines";

export const metadata = { title: "New customer PO" };

type Frame = { id: string; model: string; color: string | null; size: string | null; upc: string | null; brands: { name: string } | null };

export default async function NewOrderPage({ searchParams }: PageProps<"/orders/new">) {
  const supabase = await createClient();
  const [{ data: customers }, { data: framesRaw }, { data: stores }] = await Promise.all([
    supabase.from("customers").select("id, company_name, shipping_address, ship_to_state").eq("active", true).order("company_name"),
    supabase.from("frames").select("id, model, color, size, upc, brands(name)").eq("active", true).order("model"),
    supabase.from("stores").select("id, name").eq("active", true).order("name"),
  ]);
  const frames = ((framesRaw ?? []) as unknown as Frame[])
    .map((f) => ({ id: f.id, name: [f.brands?.name, f.model, f.color, f.size, f.upc && `(${f.upc})`].filter(Boolean).join(" ") }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <PageHead
        title="New customer PO"
        sub="The customer's markup and each store's payout terms in force on the PO date are saved on the order."
      />
      <Flash searchParams={searchParams} />
      <form action={createCustomerPo} className="card form">
        <div className="row">
          <label>
            Customer
            <select name="customer_id" required>
              {customers?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.company_name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Customer&apos;s PO number
            <input name="po_number" required />
          </label>
          <label>
            PO date
            <input type="date" name="po_date" defaultValue={todayISO()} required />
          </label>
        </div>
        <div className="row">
          <label>
            Ship-to address
            <textarea name="ship_to_address" placeholder="Leave blank to use the customer's shipping address" />
          </label>
          <label style={{ flex: "0 0 140px" }}>
            Ship-to state
            <input name="ship_to_state" maxLength={2} placeholder="Customer's" />
          </label>
        </div>
        <OrderLines frames={frames} stores={stores ?? []} />
        <label>
          Notes
          <input name="notes" />
        </label>
        <div>
          <button>Save customer PO</button>
        </div>
      </form>
    </>
  );
}
