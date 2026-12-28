import Link from "next/link";
import { Bulk, BulkAction, BulkBar, Tick, TickAll } from "@/components/bulk";
import { Flash } from "@/components/flash";
import { Badge, CardHead, Empty, PageHead, Table, todayISO } from "@/components/ui";
import { isAdmin, requireInternal } from "@/lib/auth";
import { date } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { reopenTriage, unbillTriage } from "./actions";
import { TriageForm, type TriageLine, type TriagePo } from "./triage-form";

export const metadata = { title: "Triage" };

type Row = TriageLine & {
  triage_number: string;
  received_on: string;
  brand_invoice_number: string | null;
  document_id: string | null;
  store: string;
  brand: string;
  from_po_number: string | null;
  customer: string | null;
  status: "open" | "billed" | "closed";
  updated_at: string;
  customer_po_id: string | null;
  customer_po_number: string | null;
  receiving_id: string | null;
  invoice_id: string | null;
  invoice_number: string | null;
};

/** Frames a brand invoiced that weren't on the PO, until each is billed to a customer or closed. */
export default async function TriagePage({ searchParams }: PageProps<"/triage">) {
  const admin = isAdmin(await requireInternal());
  const supabase = await createClient();
  const [{ data: openRaw }, { data: doneRaw }, { data: customersRaw }] = await Promise.all([
    supabase
      .from("v_triage_lines")
      .select("*")
      .eq("status", "open")
      .order("received_on")
      .order("triage_number")
      .order("created_at")
      .order("id"),
    supabase.from("v_triage_lines").select("*").neq("status", "open").order("updated_at", { ascending: false }).limit(100),
    supabase.from("customers").select("id, company_name, active").order("company_name"),
  ]);
  const open = (openRaw ?? []) as Row[];
  const finished = (doneRaw ?? []) as Row[];
  const chosen = new Set(open.map((l) => l.customer_id));
  const customers = (customersRaw ?? []).filter((c) => c.active || chosen.has(c.id)).map((c) => ({ id: c.id, name: c.company_name }));

  const pos = new Map<string, TriagePo>();
  for (const l of open) {
    const po = pos.get(l.triage_po_id) ?? {
      id: l.triage_po_id,
      number: l.triage_number,
      about: [
        `${l.brand} through ${l.store}`,
        l.brand_invoice_number && `invoice ${l.brand_invoice_number}`,
        l.from_po_number ? `came with ${l.from_po_number}` : "no PO",
        date(l.received_on),
      ]
        .filter(Boolean)
        .join(" · "),
      document_id: l.document_id,
      lines: [],
    };
    po.lines.push(l);
    pos.set(l.triage_po_id, po);
  }

  return (
    <>
      <PageHead title="Triage" sub="Items a brand invoiced that weren't on the PO. Label them and choose who to bill." />
      <Flash searchParams={searchParams} />
      {open.length ? (
        <TriageForm
          // Starts over from what is saved once something changed.
          key={open.map((l) => l.id + l.updated_at).join()}
          pos={[...pos.values()]}
          customers={customers}
          usedLabels={[...new Set([...open, ...finished].flatMap((l) => l.label ?? []))]}
          canDelete={admin}
          today={todayISO()}
        />
      ) : (
        <div className="card">
          <Empty>
            Nothing in triage. Scan an item that isn&apos;t on the PO while <Link href="/receive">receiving a brand invoice</Link> and it
            shows here.
          </Empty>
        </div>
      )}

      {finished.length > 0 && (
        <div className="card">
          <CardHead title="Done" note="Billed to a customer, or closed without billing." />
          <Bulk noun={["item", "items"]} items={finished.map((l) => ({ id: l.id, name: l.description }))}>
            <BulkBar>
              {admin && (
                <BulkAction
                  label="Move back to triage"
                  action={unbillTriage}
                  targets={Object.fromEntries(finished.filter((l) => l.status === "billed" && !l.invoice_id).map((l) => [l.id, [l.id]]))}
                  skipped="closed, or already on an invoice"
                >
                  <p>They come off To invoice, and you can choose who to bill again.</p>
                </BulkAction>
              )}
              <BulkAction
                label="Open again"
                action={reopenTriage}
                targets={Object.fromEntries(finished.filter((l) => l.status === "closed").map((l) => [l.id, [l.id]]))}
                skipped="not closed"
              />
            </BulkBar>
            <Table>
              <thead>
                <tr>
                  <th className="tick">
                    <TickAll />
                  </th>
                  <th>Item</th>
                  <th className="num">Pieces</th>
                  <th>Label</th>
                  <th>Billed to</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {finished.map((l) => (
                  <tr key={l.id}>
                    <td className="tick">
                      <Tick id={l.id} />
                    </td>
                    <td>
                      {l.description}
                      <div className="note">
                        {l.triage_number} · {l.brand}
                      </div>
                    </td>
                    <td className="num">{l.quantity}</td>
                    <td>{l.label}</td>
                    <td>
                      {l.status === "billed" && (
                        <>
                          {l.customer}
                          <div className="note">
                            PO <Link href={`/orders/${l.customer_po_id}`}>{l.customer_po_number}</Link>
                          </div>
                        </>
                      )}
                    </td>
                    <td>
                      {l.invoice_id ? (
                        <Link href={`/invoices/${l.invoice_id}`}>{l.invoice_number}</Link>
                      ) : l.status === "closed" ? (
                        <Badge value="closed" text="Closed, not billed" />
                      ) : l.receiving_id ? (
                        <Link href={`/receivings/${l.receiving_id}`}>To invoice</Link>
                      ) : (
                        <Badge value="warn" text="Moved back to not received" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Bulk>
        </div>
      )}
    </>
  );
}
