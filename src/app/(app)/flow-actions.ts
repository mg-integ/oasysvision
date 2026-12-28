"use server";

// The order flow: upload the customer's PO, submit to the brand, mark line statuses, receive against the
// brand invoice, and the rules behind them. Money maths stays in the database functions (ov_*).

import { redirect } from "next/navigation";
import { requireInternal } from "@/lib/auth";
import { back, dbMessage, done, local, str } from "@/lib/actions";
import { loadDocument, saveDocument } from "@/lib/documents";
import { buildLines, poNumberFromFileName, savedColumnsFit, type ImportColumns } from "@/lib/import";
import { lineLabel } from "@/lib/format";
import { readBill } from "@/lib/bills";
import { parseAmount, parseDiscount } from "@/lib/money";
import { readTable, type ColumnRule } from "@/lib/sheets";
import { createClient } from "@/lib/supabase/server";

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------------------
// Customer PO upload
// ---------------------------------------------------------------------------

/** Step 1: save the file. If the customer's saved columns fit, import straight away; else confirm columns. */
export async function uploadCustomerPo(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = "/orders/new";
  const customerId = str(form, "customer_id");
  const storeId = str(form, "store_id");
  const file = form.get("file") as File | null;
  if (!customerId || !storeId) back(here, "Choose the customer and the store.");
  let docId: string;
  let table;
  try {
    const saved = await saveDocument(supabase, "customer_po", file as File);
    docId = saved.id;
    table = await readTable(saved.data, (file as File).name);
  } catch (e) {
    back(here, errorText(e));
  }
  const poNumber = str(form, "po_number") ?? poNumberFromFileName((file as File).name);
  const poDate = str(form, "po_date");
  const params = new URLSearchParams({ doc: docId!, customer: customerId!, store: storeId!, date: poDate ?? "", po: poNumber ?? "" });

  const { data: customer } = await supabase.from("customers").select("import_columns").eq("id", customerId!).single();
  const cols = savedColumnsFit(customer?.import_columns as ImportColumns, table!.headers);
  if (!cols || !poNumber) redirect(`/orders/new/columns?${params}`);
  await importNow(customerId!, storeId!, poNumber!, poDate, docId!, cols!, null, `/orders/new/columns?${params}`);
}

/** Step 2 (first time for a customer, or when the file changed): the columns are confirmed and saved. */
export async function importWithColumns(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const customerId = str(form, "customer_id")!;
  const params = new URLSearchParams({
    doc: str(form, "doc") ?? "",
    customer: customerId,
    store: str(form, "store_id") ?? "",
    date: str(form, "po_date") ?? "",
    po: str(form, "po_number") ?? "",
  });
  const here = `/orders/new/columns?${params}`;
  const cols: ImportColumns = {
    upc: str(form, "col_upc"),
    quantity: str(form, "col_quantity"),
    brand: str(form, "col_brand"),
    model: str(form, "col_model"),
    color: str(form, "col_color"),
    size: str(form, "col_size"),
    expected_price: str(form, "col_expected_price"),
  };
  if (!str(form, "po_number")) back(here, "Enter the customer's PO number.");
  if (!str(form, "store_id")) back(here, "Choose the store.");
  // Remember the columns for this customer's next file.
  await supabase.from("customers").update({ import_columns: cols }).eq("id", customerId);
  await importNow(customerId, str(form, "store_id")!, str(form, "po_number")!, str(form, "po_date"), str(form, "doc")!, cols, str(form, "fixed_brand_id"), here);
}

async function importNow(
  customerId: string,
  storeId: string,
  poNumber: string,
  poDate: string | null,
  docId: string,
  cols: ImportColumns,
  fixedBrandId: string | null,
  errorPath: string,
) {
  const supabase = await createClient();
  // The same PO uploaded again: show the one already in the system instead of a bare "already exists".
  const { data: existing } = await supabase
    .from("customer_pos")
    .select("id")
    .eq("customer_id", customerId)
    .eq("po_number", poNumber.trim())
    .maybeSingle();
  if (existing) {
    back(
      `/orders/${existing.id}`,
      `Customer PO ${poNumber.trim()} is already in the system (below). To upload it again as a separate order, give it a different PO number.`,
    );
  }
  const doc = await loadDocument(supabase, docId);
  if (!doc) back("/orders/new", "The uploaded file was not found. Upload it again.");
  const table = await readTable(doc!.data, doc!.file_name);
  const { data: brands } = await supabase.from("brands").select("id, name, active");
  const { lines, errors } = buildLines(table, cols, brands ?? [], fixedBrandId);
  if (errors.length) back(errorPath, errors.join(" "));
  const { data: off, error: offError } = await supabase.rpc("ov_inactive_frames", { p_upcs: lines.flatMap((l) => l.upc ?? []) });
  if (offError) back(errorPath, dbMessage(offError));
  const inactive = (off ?? []) as string[];
  if (inactive.length) {
    const more = inactive.length > 8 ? ` and ${inactive.length - 8} more` : "";
    back(errorPath, `These frames are marked inactive: ${inactive.slice(0, 8).join(", ")}${more}. Mark them active on their brand's page, or take them out of the file.`);
  }
  const { data, error } = await supabase.rpc("ov_import_customer_po", {
    p_customer_id: customerId,
    p_store_id: storeId,
    p_po_number: poNumber,
    p_po_date: poDate ?? new Date().toISOString().slice(0, 10),
    p_document_id: docId,
    p_headers: table.headers,
    p_lines: lines,
  });
  if (error) back(errorPath, dbMessage(error));
  const n = lines.length;
  redirect(
    `/orders/${data}?ok=${encodeURIComponent(`Imported ${n} line${n === 1 ? "" : "s"}. Download each brand's file, send it, then mark it submitted.`)}`,
  );
}

// ---------------------------------------------------------------------------
// Brand PO
// ---------------------------------------------------------------------------

export async function submitBrandPo(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "brand_po_id")!;
  const on = str(form, "submitted_on");
  const { error } = await supabase.rpc("ov_submit_brand_po", { p_brand_po_id: id, p_submitted_on: on });
  // The date decides which period's cap applies, so the page shows the cap for the date that was refused.
  if (error) back(`/brand-pos/${id}${on ? `?on=${on}` : ""}`, dbMessage(error));
  done(`/brand-pos/${id}`, "Marked submitted. When the brand answers, mark it confirmed.");
}

/** Saves every line's status. "Mark all" and the buttons for the ticked lines override what the lines show.
 *  "Mark confirmed" saves them too, then the lines still not confirmed become In stock. */
export async function saveLineStatuses(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "brand_po_id")!;
  const all = str(form, "set_all");
  const bulk = str(form, "set_selected");
  const settable = form.getAll("line").map(String);
  const ticked = new Set(bulk ? form.getAll("selected").map(String) : []);
  // Shipped lines can be ticked too (to move them back), but their status isn't set by hand.
  const selected = new Set(settable.filter((lineId) => ticked.has(lineId)));
  const lines = settable.map((lineId) => ({
    brand_po_line_id: lineId,
    status: all ?? (selected.has(lineId) ? bulk : str(form, `status_${lineId}`)) ?? "pending",
    note: str(form, `note_${lineId}`),
  }));
  const { error } = await supabase.rpc("ov_set_line_statuses", { p_brand_po_id: id, p_lines: lines });
  if (error) back(`/brand-pos/${id}`, dbMessage(error));
  if (str(form, "confirm")) {
    const { error: confirmError } = await supabase.rpc("ov_confirm_brand_po", {
      p_brand_po_id: id,
      p_confirmed_on: str(form, "confirmed_on"),
    });
    if (confirmError) back(`/brand-pos/${id}`, dbMessage(confirmError));
    done(`/brand-pos/${id}`, "Marked confirmed. Items not marked backordered or discontinued are now in stock.");
  }
  done(
    `/brand-pos/${id}`,
    selected.size ? `${selected.size} item${selected.size === 1 ? "" : "s"} changed to ${lineLabel(bulk)}.` : "Line statuses saved.",
  );
}

export async function saveBrandPoPricing(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "brand_po_id")!;
  const here = `/brand-pos/${id}`;
  const brandDisc = parseDiscount(form.get("brand_discount_pct"));
  const custDisc = parseDiscount(form.get("customer_discount_pct"));
  const profit = parseAmount(form.get("profit_value"));
  if (brandDisc === null || custDisc === null || profit === null) back(here, "Enter both discounts (0 to 99.99) and the profit.");
  const { data: before } = await supabase.from("v_brand_pos").select("store, brand, brand_discount_pct, customer_discount_pct").eq("id", id).single();
  const { error } = await supabase.rpc("ov_update_brand_po_pricing", {
    p_brand_po_id: id,
    p_brand_discount_pct: brandDisc,
    p_customer_discount_pct: custDisc,
    p_profit_type: str(form, "profit_type"),
    p_profit_value: profit,
  });
  if (error) back(here, dbMessage(error));
  // The database saves a changed discount as the store's own too; say so.
  const changed =
    before && (Number(before.brand_discount_pct) !== Number(brandDisc) || Number(before.customer_discount_pct) !== Number(custDisc));
  done(here, changed ? `Pricing saved. New ${before.brand} POs through ${before.store} start with this discount too.` : "Pricing for this PO saved.");
}

export async function updateStorePoNumber(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "id")!;
  const { error } = await supabase
    .from("brand_pos")
    .update({ store_po_number: str(form, "store_po_number"), notes: str(form, "notes") })
    .eq("id", id);
  if (error) back(`/brand-pos/${id}`, dbMessage(error));
  done(`/brand-pos/${id}`, "Saved.");
}

// ---------------------------------------------------------------------------
// Receiving
// ---------------------------------------------------------------------------

/** Upload a brand invoice. From a PO's receive page it goes straight there; otherwise the Receive page
 *  reads it and suggests the open PO it belongs to. */
export async function uploadBrandInvoice(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const file = form.get("file") as File | null;
  const chosen = str(form, "brand_po_id");
  const here = chosen ? `/brand-pos/${chosen}/receive` : "/receive";
  let docId: string;
  try {
    if (!file || !/\.(pdf|xlsx|csv)$/i.test(file.name)) throw new Error("Choose a PDF, Excel (.xlsx) or CSV file.");
    docId = (await saveDocument(supabase, "brand_invoice", file)).id;
  } catch (e) {
    back(here, errorText(e));
  }
  redirect(chosen ? `/brand-pos/${chosen}/receive?doc=${docId!}` : `/receive?doc=${docId!}`);
}

/** Items that arrived but aren't on the PO, as the receive table sends them. */
function readExtras(form: FormData, here: string) {
  type Typed = { code?: string; codes?: string[]; description?: string; qty?: number; price?: string; net?: string };
  let typed: Typed[] = [];
  try {
    const parsed = JSON.parse(str(form, "extras") ?? "[]");
    if (Array.isArray(parsed)) typed = parsed;
  } catch {
    back(here, "The items for Triage could not be read. Try again.");
  }
  const amount = (v: string | undefined, name: string) => {
    if (!v?.trim()) return null;
    const n = parseAmount(v);
    if (n === null || n.startsWith("-")) back(here, `"${v}" isn't a price (${name}).`);
    return n;
  };
  return typed.map((x) => {
    const name = x.description?.trim() || x.code || "item for Triage";
    return {
      code: x.code ?? "",
      codes: (x.codes ?? []).map(String).slice(0, 10),
      description: x.description ?? "",
      quantity: Math.trunc(Number(x.qty)) || 0,
      list_cost: amount(x.price, name),
      net_amount: amount(x.net, name),
    };
  });
}

/** Receives what is on the PO and puts the rest in Triage. Without a PO, everything goes to Triage. */
export async function receiveAndShip(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "brand_po_id");
  const doc = str(form, "document_id");
  const here = `${id ? `/brand-pos/${id}/receive` : "/receive/no-po"}${doc ? `?doc=${doc}` : ""}`;
  if (!id && !str(form, "account_id")) back(here, "Choose the store and brand.");
  const lines = [];
  for (const lineId of form.getAll("line").map(String)) {
    const qty = Number.parseInt(str(form, `qty_${lineId}`) ?? "0", 10) || 0;
    if (qty <= 0) continue;
    const price = parseAmount(form.get(`price_${lineId}`));
    if (!price) back(here, "Enter the brand invoice price for every item you checked off.");
    const net = str(form, `net_${lineId}`) ? parseAmount(form.get(`net_${lineId}`)) : null;
    let codes: string[] = [];
    try {
      const parsed = JSON.parse(str(form, `codes_${lineId}`) ?? "[]");
      if (Array.isArray(parsed)) codes = parsed.map(String).slice(0, 10);
    } catch {
      codes = [];
    }
    lines.push({
      brand_po_line_id: lineId,
      quantity: qty,
      list_cost: price,
      net_amount: net,
      backordered: form.get(`bo_${lineId}`) === "on",
      codes,
    });
  }
  const extras = readExtras(form, here);
  if (!lines.length && !extras.length) back(here, "Scan or check off at least one item.");
  if (!str(form, "invoice_date")) back(here, "Enter the date on the brand invoice.");
  const { data, error } = await supabase.rpc("ov_receive_with_triage", {
    p_brand_po_id: id,
    p_account_id: str(form, "account_id"),
    p_received_on: str(form, "received_on"),
    p_brand_invoice_number: str(form, "brand_invoice_number"),
    p_document_id: doc,
    p_carrier: str(form, "carrier"),
    p_tracking_number: str(form, "tracking_number"),
    p_notes: str(form, "notes"),
    p_lines: lines,
    p_bill: readBill(form, here),
    p_extras: extras,
  });
  if (error) back(here, dbMessage(error));
  const made = data as { receiving_id: string | null; triage_number: string | null };
  if (!made.receiving_id) done("/triage", `Put in Triage as ${made.triage_number}. Label the items and choose who to bill.`);
  const rest = made.triage_number ? ` What isn't on the PO is in Triage as ${made.triage_number}.` : "";
  redirect(`/receivings/${made.receiving_id}?ok=${encodeURIComponent(`Received and marked shipped. Now invoice it.${rest}`)}`);
}

/** Takes received items back, as if they never arrived, and shows them open on the brand PO. */
export async function undoReceiving(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = local(str(form, "here"));
  const { data, error } = await supabase.rpc("ov_undo_receiving", {
    p_receiving_line_ids: form.getAll("receiving_line").map(String),
  });
  if (error) back(here, dbMessage(error));
  done(`/brand-pos/${str(form, "brand_po_id")}`, `${data} frame${data === 1 ? "" : "s"} moved back to not received.`);
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** The discounts typed for several stores and brands at once. Only the ones that were changed are written, so a page
 *  left open doesn't undo a discount changed on a PO in the meantime. */
export async function saveDiscounts(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = local(str(form, "back"));
  const updates: { id: string; row: Record<string, string> }[] = [];
  for (const id of form.getAll("account").map(String)) {
    const row: Record<string, string> = {};
    for (const key of ["brand", "customer"]) {
      const typed = parseDiscount(form.get(`${key}_${id}`));
      if (typed === null) back(here, "Enter each discount as a number from 0 to 99.99.");
      if (Number(typed) !== Number(str(form, `${key}_was_${id}`))) row[`${key}_discount_pct`] = typed!;
    }
    if (Object.keys(row).length) updates.push({ id, row });
  }
  if (!updates.length) done(here, "No discount was changed.");
  for (const { id, row } of updates) {
    const { data, error } = await supabase.from("store_brand_accounts").update(row).eq("id", id).select("id");
    if (error) back(here, dbMessage(error));
    if (!data?.length) back(here, "A discount was not saved: the account may have been deleted, or you don't have permission.");
  }
  done(here, "Discounts saved. New POs use them; POs already made keep theirs.");
}

/** A store's account with a brand: its number, and how the PO file is reformatted for that brand. */
export async function saveAccountRules(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "id")!;
  const here = str(form, "back") ?? "/stores";
  let rules: ColumnRule[] = [];
  try {
    rules = (JSON.parse(String(form.get("po_columns") ?? "[]")) as ColumnRule[]).filter((r) => r.from);
  } catch {
    back(here, "The column rules could not be read.");
  }
  const { error } = await supabase
    .from("store_brand_accounts")
    .update({
      account_number: str(form, "account_number"),
      po_file_type: str(form, "po_file_type") ?? "xlsx",
      po_columns: rules,
    })
    .eq("id", id);
  if (error) back(here, dbMessage(error));
  done(here, "Rules saved. New POs use them; POs already made keep theirs.");
}

export async function saveBrandProfit(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "id")!;
  const here = `/brands/${id}`;
  const value = parseAmount(form.get("profit_value"));
  if (value === null) back(here, "Enter the profit.");
  const { error } = await supabase
    .from("brands")
    .update({
      profit_type: str(form, "profit_type"),
      profit_value: value,
      invoice_columns: {
        upc: str(form, "inv_upc"),
        quantity: str(form, "inv_quantity"),
        price: str(form, "inv_price"),
        net: str(form, "inv_net"),
      },
    })
    .eq("id", id);
  if (error) back(here, dbMessage(error));
  done(here, "Saved. New POs use this profit; POs already made keep theirs.");
}

/** The store's share of the profit. Ends the current share yesterday and starts the new one today. */
export async function setStoreShare(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const storeId = str(form, "store_id")!;
  const here = `/stores/${storeId}`;
  const pct = parseAmount(form.get("share_pct"));
  if (pct === null) back(here, "Enter the store's share of the profit.");
  const starts = str(form, "starts_on") ?? new Date().toISOString().slice(0, 10);
  const dayBefore = new Date(`${starts}T00:00:00Z`);
  dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
  const { data: current } = await supabase
    .from("store_payout_terms")
    .select("id, starts_on")
    .eq("store_id", storeId)
    .is("ends_on", null)
    .maybeSingle();
  if (current) {
    if (current.starts_on >= starts) back(here, "The current share started on or after that date. Pick a later start date.");
    const { error } = await supabase
      .from("store_payout_terms")
      .update({ ends_on: dayBefore.toISOString().slice(0, 10) })
      .eq("id", current.id);
    if (error) back(here, dbMessage(error));
  }
  const { error } = await supabase
    .from("store_payout_terms")
    .insert({ store_id: storeId, method: "profit_pct", rate_pct: pct, starts_on: starts, note: str(form, "note") });
  if (error) back(here, dbMessage(error));
  done(here, "Profit share saved. Orders already placed keep the share they were placed with.");
}
