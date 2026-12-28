import Link from "next/link";
import { notFound } from "next/navigation";
import { ActiveButton } from "@/components/active-button";
import { DeleteButton } from "@/components/delete-button";
import { Flash } from "@/components/flash";
import { ManufacturerFields } from "@/components/manufacturer-fields";
import { SubmitButton } from "@/components/submit-button";
import { Badge, CardHead, Empty, PageHead, Table } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { saveManufacturer } from "../../record-actions";

export default async function ManufacturerPage({ params, searchParams }: PageProps<"/manufacturers/[id]">) {
  const { id } = await params;
  const canDelete = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: m }, { data: brands }] = await Promise.all([
    supabase.from("manufacturers").select("*").eq("id", id).single(),
    supabase.from("brands").select("id, name, active, frames(count)").eq("manufacturer_id", id).order("name"),
  ]);
  if (!m) notFound();
  return (
    <>
      <PageHead
        back={{ href: "/manufacturers", label: "Manufacturers" }}
        title={m.name}
        status={!m.active && <Badge value="warn" text="Inactive" />}
      >
        <ActiveButton kind="manufacturer" id={id} active={m.active} here={`/manufacturers/${id}`} />
        {canDelete && <DeleteButton kind="manufacturer" id={id} name={`Manufacturer ${m.name}`} after="/manufacturers" />}
      </PageHead>
      <Flash searchParams={searchParams} />
      <div className="card">
        <CardHead title="Brands" note="To add brands, tick them under Brands and frames and set the manufacturer.">
          <Link className="btn secondary small" href="/brands">
            Choose brands
          </Link>
        </CardHead>
        {brands?.length ? (
          <Table>
            <thead>
              <tr>
                <th>Brand</th>
                <th className="num">Frames</th>
              </tr>
            </thead>
            <tbody>
              {brands.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link href={`/brands/${b.id}`}>{b.name}</Link> {!b.active && <Badge value="warn" text="Inactive" />}
                  </td>
                  <td className="num">{(b.frames as unknown as { count: number }[])[0]?.count ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>No brands yet.</Empty>
        )}
      </div>
      <div className="card">
        <CardHead title="Details" />
        <form action={saveManufacturer} className="form">
          <input type="hidden" name="id" value={id} />
          <ManufacturerFields m={m} />
          <div>
            <SubmitButton>Save details</SubmitButton>
          </div>
        </form>
      </div>
    </>
  );
}
