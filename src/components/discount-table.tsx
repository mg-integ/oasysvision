import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { Empty, Table } from "@/components/ui";
import { pct } from "@/lib/money";
import { saveDiscounts } from "@/app/(app)/flow-actions";
import { addBrandAccount } from "@/app/(app)/record-actions";

export type DiscountRow = {
  /** The store's account with the brand. */
  id: string;
  name: string;
  href: string;
  account: string;
  brandPct: string;
  customerPct: string;
};

const plain = (v: string) => pct(v).replace("%", "");

/** The two discounts for each store and brand, edited together. `of` is what the rows are. */
export function DiscountTable({ of, rows, here }: { of: "Brand" | "Store"; rows: DiscountRow[]; here: string }) {
  if (!rows.length) return <Empty>{of === "Brand" ? "No brands yet." : "No stores yet."}</Empty>;
  const field = (r: DiscountRow, key: "brand" | "customer", value: string, label: string) => (
    <>
      <input type="hidden" name={`${key}_was_${r.id}`} value={plain(value)} />
      <input
        key={value}
        name={`${key}_${r.id}`}
        className="amt"
        inputMode="decimal"
        defaultValue={plain(value)}
        aria-label={`${label}, ${r.name}`}
        required
      />
    </>
  );
  return (
    <form action={saveDiscounts} className="form">
      <input type="hidden" name="back" value={here} />
      <Table>
        <thead>
          <tr>
            <th>{of}</th>
            <th className="num">We get %</th>
            <th className="num">Customer gets %</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <input type="hidden" name="account" value={r.id} />
                <Link href={r.href}>{r.name}</Link>
                <div className="note">{r.account}</div>
              </td>
              <td className="num">{field(r, "brand", r.brandPct, "Discount we get %")}</td>
              <td className="num">{field(r, "customer", r.customerPct, "Discount customer gets %")}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div>
        <SubmitButton>Save discounts</SubmitButton>
      </div>
    </form>
  );
}

/** Opens a store's account with a brand, with its discounts. One side is fixed by the page it is on. */
export function AddAccountForm({
  fixed,
  choices,
  here,
}: {
  fixed: { name: "store_id" | "brand_id"; id: string };
  choices: { id: string; name: string }[];
  here: string;
}) {
  const [name, label] = fixed.name === "store_id" ? ["brand_id", "Brand"] : ["store_id", "Store"];
  return (
    <form action={addBrandAccount} className="form">
      <input type="hidden" name={fixed.name} value={fixed.id} />
      <input type="hidden" name="back" value={here} />
      <label>
        {label}
        <select name={name} required>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Account number
        <input name="account_number" required />
      </label>
      <div className="row">
        <label>
          Discount we get %
          <input name="brand_discount_pct" inputMode="decimal" defaultValue="0" required />
        </label>
        <label>
          Discount customer gets %
          <input name="customer_discount_pct" inputMode="decimal" defaultValue="0" required />
        </label>
      </div>
      <div>
        <SubmitButton>Add {label.toLowerCase()}</SubmitButton>
      </div>
    </form>
  );
}
