import { Flash } from "@/components/flash";
import { SubmitButton } from "@/components/submit-button";
import { PageHead, todayISO } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { uploadCustomerPo } from "../../flow-actions";

export const metadata = { title: "Upload a customer PO" };

export default async function NewOrderPage({ searchParams }: PageProps<"/orders/new">) {
  const supabase = await createClient();
  const [{ data: customers }, { data: stores }] = await Promise.all([
    supabase.from("customers").select("id, company_name").eq("active", true).order("company_name"),
    supabase.from("stores").select("id, name").eq("active", true).order("name"),
  ]);

  return (
    <>
      <PageHead
        back={{ href: "/orders", label: "Customer POs" }}
        title="Upload a customer PO"
        sub="Upload the customer's Excel or CSV file. Each brand in it becomes its own brand PO, with our PO number and the store's rules for that brand."
      />
      <Flash searchParams={searchParams} />
      <form action={uploadCustomerPo} className="card form" style={{ maxWidth: 760 }}>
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
            Store placing the order
            <select name="store_id" required>
              {stores?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          PO file (.xlsx or .csv)
          <input type="file" name="file" accept=".xlsx,.csv" required />
        </label>
        <div className="row">
          <label>
            Customer&apos;s PO number
            <input name="po_number" placeholder="Read from the file name if blank" />
          </label>
          <label>
            PO date
            <input type="date" name="po_date" defaultValue={todayISO()} required />
          </label>
        </div>
        <div className="form-foot">
          <SubmitButton>Upload PO</SubmitButton>
          <span className="note">
            For a customer&apos;s first file you&apos;ll confirm the columns once. After that they&apos;re remembered.
          </span>
        </div>
      </form>
    </>
  );
}
