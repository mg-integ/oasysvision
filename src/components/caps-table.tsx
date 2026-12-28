import Link from "next/link";
import { saveCaps } from "@/app/(app)/cap-actions";
import { SubmitButton } from "@/components/submit-button";
import { Badge, Table } from "@/components/ui";
import { capState, groupCaps, type CapUsage } from "@/lib/caps";

function State({ u }: { u: Pick<CapUsage, "order_cap" | "ordered" | "waiting"> }) {
  const s = capState(u);
  return s ? <Badge value={s.kind} text={s.text} /> : <span className="note">No cap</span>;
}

/** Caps to type in, next to what was ordered. `by` names the groups; `only` leaves the group headings out. */
export function CapsTable({ rows, by, only, here, name }: { rows: CapUsage[]; by: "store" | "brand"; only?: boolean; here: string; name: string }) {
  const link = (kind: "store" | "brand", r: CapUsage) => (
    <Link href={`/${kind}s/${kind === "store" ? r.store_id : r.brand_id}`}>{r[kind]}</Link>
  );
  const other = by === "store" ? "brand" : "store";
  return (
    <form action={saveCaps}>
      <Table>
        <thead>
          <tr>
            <th>{by === "store" ? "Brand" : "Store"}</th>
            <th>Cap (pieces)</th>
            <th className="num">Ordered, {name}</th>
            <th>Room</th>
            <th className="num">Not sent yet</th>
            <th className="num">Period before</th>
          </tr>
        </thead>
        {groupCaps(rows, by).map((g) => (
          <tbody key={g.id}>
            {!only && (
              <tr className="group">
                <th scope="rowgroup">{link(by, g.rows[0])}</th>
                <td>{g.cap === null ? <span className="note">Not all set</span> : g.cap.toLocaleString("en-US")}</td>
                <td className="num">{g.ordered}</td>
                <td>{g.cap !== null && <State u={{ order_cap: g.cap, ordered: g.ordered, waiting: g.waiting }} />}</td>
                <td className="num">{g.waiting}</td>
                <td className="num">{g.previous}</td>
              </tr>
            )}
            {g.rows.map((r) => (
              <tr key={r.account_id}>
                <td>
                  {link(other, r)}
                  <div className="note">Account {r.account_number}</div>
                </td>
                <td>
                  <input type="hidden" name="account" value={r.account_id} />
                  <input type="hidden" name={`was_${r.account_id}`} value={r.order_cap ?? ""} />
                  <input
                    // A saved cap shows at once; an unsaved one is kept while typing.
                    key={r.order_cap ?? ""}
                    className="qty"
                    name={`cap_${r.account_id}`}
                    inputMode="numeric"
                    defaultValue={r.order_cap ?? ""}
                    placeholder="None"
                    aria-label={`Cap for ${r.brand} through ${r.store}, in pieces`}
                  />
                </td>
                <td className="num">{r.ordered}</td>
                <td>
                  <State u={r} />
                </td>
                <td className="num">{r.waiting}</td>
                <td className="num">{r.previous}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </Table>
      <div className="form-foot" style={{ marginTop: 16 }}>
        <input type="hidden" name="back" value={here} />
        <SubmitButton>Save caps</SubmitButton>
        <span className="note">Blank means no cap.</span>
      </div>
    </form>
  );
}
