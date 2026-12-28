"use server";

// Triage: items a brand invoiced that weren't on the PO. Named, labeled and billed here (ov_*_triage* functions).

import { requireInternal } from "@/lib/auth";
import { back, dbMessage, done, str } from "@/lib/actions";
import { countOf } from "@/lib/bulk";
import { parseAmount } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

const HERE = "/triage";
const ITEMS = ["item", "items"] as const;

type Typed = {
  id: string;
  description: string;
  upc: string;
  quantity: string;
  list_cost: string;
  net_amount: string;
  label: string;
  customer_id: string;
};

/** Every button on the open list saves what was typed first, then does its own step to the ticked items. */
export async function updateTriage(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const intent = str(form, "intent") ?? "save";
  const ids = form.getAll("selected").map(String);

  let typed: Typed[] = [];
  try {
    typed = JSON.parse(str(form, "changed") ?? "[]") as Typed[];
  } catch {
    back(HERE, "The changes could not be read. Try again.");
  }
  if (typed.length) {
    const amount = (v: string, name: string) => {
      if (!v.trim()) return null;
      const n = parseAmount(v);
      if (n === null || n.startsWith("-")) back(HERE, `"${v}" isn't a price (${name}).`);
      return n;
    };
    const lines = typed.map((t) => ({
      ...t,
      quantity: /^\d+$/.test(t.quantity.trim()) ? Number(t.quantity) : 0,
      list_cost: amount(t.list_cost, t.description),
      net_amount: amount(t.net_amount, t.description),
    }));
    const { error } = await supabase.rpc("ov_save_triage_lines", { p_lines: lines });
    if (error) back(HERE, dbMessage(error));
  }
  if (intent === "save") done(HERE, typed.length ? "Saved." : "Nothing was changed.");

  if (intent === "split") {
    const { error } = await supabase.rpc("ov_split_triage_line", {
      p_line_id: str(form, "split_id"),
      p_quantity: Number.parseInt(str(form, "split_quantity") ?? "", 10) || null,
    });
    if (error) back(HERE, dbMessage(error));
    done(HERE, "Split. Each part can go to a different customer.");
  }

  if (!ids.length) back(HERE, "Tick the items first.");
  if (intent === "bill") {
    const { data, error } = await supabase.rpc("ov_bill_triage", {
      p_line_ids: ids,
      p_customer_po_number: str(form, "customer_po_number"),
      p_shipped_on: str(form, "shipped_on"),
    });
    if (error) back(HERE, dbMessage(error));
    const n = (data as string[]).length;
    done("/invoices", `${countOf(ids.length, ITEMS)} ready to bill: ${countOf(n, ["shipment", "shipments"])} added to To invoice.`);
  }
  if (intent === "close") {
    const { error } = await supabase.rpc("ov_close_triage_lines", { p_line_ids: ids, p_closed: true });
    if (error) back(HERE, dbMessage(error));
    done(HERE, `${countOf(ids.length, ITEMS)} closed without billing.`);
  }
  if (intent === "delete") {
    const { error } = await supabase.rpc("ov_delete_triage_lines", { p_line_ids: ids });
    if (error) back(HERE, dbMessage(error));
    done(HERE, `${countOf(ids.length, ITEMS)} deleted.`);
  }
  back(HERE, "That button isn't known. Refresh the page.");
}

/** Closed items open again. */
export async function reopenTriage(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const ids = form.getAll("target").map(String);
  const { error } = await supabase.rpc("ov_close_triage_lines", { p_line_ids: ids, p_closed: false });
  if (error) back(HERE, dbMessage(error));
  done(HERE, `${countOf(ids.length, ITEMS)} open again.`);
}

/** Billed items, not invoiced yet, come back to triage. */
export async function unbillTriage(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const ids = form.getAll("target").map(String);
  const { error } = await supabase.rpc("ov_unbill_triage", { p_line_ids: ids });
  if (error) back(HERE, dbMessage(error));
  done(HERE, `${countOf(ids.length, ITEMS)} moved back to triage.`);
}
