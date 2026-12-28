import Link from "next/link";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { Modal } from "@/components/modal";
import { PickList } from "@/components/pick-list";
import { SubmitButton } from "@/components/submit-button";
import { PageHead } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { saveBrand } from "../record-actions";

export const metadata = { title: "Brands and frames" };

type Row = {
  id: string;
  name: string;
  payment_terms: string | null;
  minimums: string | null;
  active: boolean;
  manufacturer_id: string | null;
  manufacturers: { name: string } | null;
  frames: { count: number }[];
  discount_rules: { count: number }[];
};

export default async function BrandsPage({ searchParams }: PageProps<"/brands">) {
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: brands }, { data: manufacturers }] = await Promise.all([
    supabase
      .from("brands")
      .select(
        "id, name, payment_terms, minimums, active, manufacturer_id, manufacturers(name), frames(count), discount_rules(count)",
      )
      .order("name"),
    supabase.from("manufacturers").select("id, name, active").order("name"),
  ]);
  return (
    <>
      <PageHead title="Brands and frames" sub="Brand terms, frames and dated discount rules.">
        <Modal trigger="Add brand" title="Add a brand">
          <form action={saveBrand} className="form">
            <div className="row">
              <label>
                Name
                <input name="name" required />
              </label>
              <label>
                Manufacturer
                <select name="manufacturer_id" defaultValue="">
                  <option value="">None</option>
                  {manufacturers
                    ?.filter((m) => m.active)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Payment terms
                <input name="payment_terms" />
              </label>
              <label>
                Minimums
                <input name="minimums" />
              </label>
            </div>
            <label>
              Return policy
              <input name="return_policy" />
            </label>
            <div>
              <SubmitButton>Add brand</SubmitButton>
            </div>
          </form>
        </Modal>
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="card">
        <PickList
          kind="brand"
          manufacturers={manufacturers?.filter((m) => m.active) ?? []}
          columns={[
            { label: "Brand" },
            { label: "Manufacturer" },
            { label: "Payment terms" },
            { label: "Minimums" },
            { label: "Frames", num: true },
            { label: "Discount rules", num: true },
            { label: "Delete", act: true },
          ]}
          rows={((brands ?? []) as unknown as Row[]).map((b) => ({
            id: b.id,
            name: b.name,
            active: b.active,
            search: `${b.name} ${b.manufacturers?.name ?? ""}`,
            cells: [
              <Link key="name" href={`/brands/${b.id}`}>
                {b.name}
              </Link>,
              b.manufacturers && <Link href={`/manufacturers/${b.manufacturer_id}`}>{b.manufacturers.name}</Link>,
              b.payment_terms,
              b.minimums,
              b.frames[0]?.count ?? 0,
              b.discount_rules[0]?.count ?? 0,
              canDelete && <DeleteButton iconOnly kind="brand" id={b.id} name={`Brand ${b.name}`} />,
            ],
          }))}
        />
      </div>
    </>
  );
}
