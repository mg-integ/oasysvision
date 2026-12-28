import Link from "next/link";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { ManufacturerFields } from "@/components/manufacturer-fields";
import { Modal } from "@/components/modal";
import { PickList } from "@/components/pick-list";
import { SubmitButton } from "@/components/submit-button";
import { PageHead } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { saveManufacturer } from "../record-actions";

export const metadata = { title: "Manufacturers" };

type Row = {
  id: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  active: boolean;
  brands: { count: number }[];
};

export default async function ManufacturersPage({ searchParams }: PageProps<"/manufacturers">) {
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const { data } = await supabase
    .from("manufacturers")
    .select("id, name, contact_name, email, phone, active, brands(count)")
    .order("name");
  return (
    <>
      <PageHead title="Manufacturers" sub="The companies that make the brands.">
        <Modal trigger="Add manufacturer" title="Add a manufacturer">
          <form action={saveManufacturer} className="form">
            <ManufacturerFields />
            <div>
              <SubmitButton>Add manufacturer</SubmitButton>
            </div>
          </form>
        </Modal>
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="card">
        <PickList
          kind="manufacturer"
          columns={[{ label: "Manufacturer" }, { label: "Contact" }, { label: "Brands", num: true }, { label: "Delete", act: true }]}
          rows={((data ?? []) as unknown as Row[]).map((m) => {
            const contact = [m.contact_name, m.email, m.phone].filter(Boolean).join(" · ");
            return {
              id: m.id,
              name: m.name,
              active: m.active,
              search: `${m.name} ${contact}`,
              cells: [
                <Link key="name" href={`/manufacturers/${m.id}`}>
                  {m.name}
                </Link>,
                contact,
                m.brands[0]?.count ?? 0,
                canDelete && <DeleteButton iconOnly kind="manufacturer" id={m.id} name={`Manufacturer ${m.name}`} />,
              ],
            };
          })}
        />
      </div>
    </>
  );
}
