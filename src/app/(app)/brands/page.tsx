import Link from "next/link";
import { Flash } from "@/components/flash";
import { Modal } from "@/components/modal";
import { SubmitButton } from "@/components/submit-button";
import { Empty, PageHead, Table } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { saveBrand } from "../record-actions";

export const metadata = { title: "Brands and frames" };

export default async function BrandsPage({ searchParams }: PageProps<"/brands">) {
  const supabase = await createClient();
  const { data: brands } = await supabase
    .from("brands")
    .select("id, name, payment_terms, minimums, frames(count), discount_rules(count)")
    .order("name");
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
        {brands?.length ? (
          <Table>
            <thead>
              <tr>
                <th>Brand</th>
                <th>Payment terms</th>
                <th>Minimums</th>
                <th className="num">Frames</th>
                <th className="num">Discount rules</th>
              </tr>
            </thead>
            <tbody>
              {brands.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link href={`/brands/${b.id}`}>{b.name}</Link>
                  </td>
                  <td>{b.payment_terms}</td>
                  <td>{b.minimums}</td>
                  <td className="num">{(b.frames as unknown as { count: number }[])[0]?.count ?? 0}</td>
                  <td className="num">{(b.discount_rules as unknown as { count: number }[])[0]?.count ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>No brands yet.</Empty>
        )}
      </div>
    </>
  );
}
