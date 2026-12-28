"use server";

// Order workflow. Every step calls one database function (ov_*), which checks the caller, applies the
// money rules and saves the terms used. Nothing here does money maths.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireInternal } from "@/lib/auth";
import { back, dbMessage, done, str } from "@/lib/actions";
import { emailInvoice, emailNewInvoice } from "@/lib/invoice-email";
import { parseAmount } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

type OrderLine = { frame_id: string; quantity: number; store_id: string };

export async function createCustomerPo(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  let lines: OrderLine[] = [];
  try {
    lines = (JSON.parse(String(form.get("lines") ?? "[]")) as OrderLine[]).filter((l) => l.frame_id && l.store_id && l.quantity > 0);
  } catch {
    back("/orders/new", "The order lines could not be read.");
  }
  // Ship-to defaults to the customer's shipping address and state.
  const { data: customer } = await supabase
    .from("customers")
    .select("shipping_address, ship_to_state")
    .eq("id", str(form, "customer_id")!)
    .single();
  const shipToState = str(form, "ship_to_state") ?? customer?.ship_to_state ?? null;
  if (!shipToState) back("/orders/new", "Enter the ship-to state.");
  const { data, error } = await supabase.rpc("ov_create_customer_po", {
    p_customer_id: str(form, "customer_id"),
    p_po_number: str(form, "po_number"),
    p_po_date: str(form, "po_date"),
    p_ship_to_address: str(form, "ship_to_address") ?? customer?.shipping_address ?? null,
    p_ship_to_state: shipToState,
    p_notes: str(form, "notes"),
    p_lines: lines,
  });
  if (error) back("/orders/new", dbMessage(error));
  redirect(`/orders/${data}?ok=${encodeURIComponent("Customer PO saved. Next, create a brand PO for each store.")}`);
}

export async function addCustomerPoLine(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const poId = str(form, "customer_po_id")!;
  const { error } = await supabase.rpc("ov_add_customer_po_line", {
    p_customer_po_id: poId,
    p_frame_id: str(form, "frame_id"),
    p_quantity: Number.parseInt(str(form, "quantity") ?? "0", 10),
    p_store_id: str(form, "store_id"),
  });
  if (error) back(`/orders/${poId}`, dbMessage(error));
  done(`/orders/${poId}`, "Line added.");
}

export async function createBrandPo(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const poId = str(form, "customer_po_id")!;
  const here = `/orders/${poId}`;
  const lineIds = form.getAll("line").map(String);
  const lines = [];
  for (const id of lineIds) {
    const listCost = parseAmount(form.get(`list_cost_${id}`));
    if (!listCost) back(here, "Type the list cost from the store's brand PO for every line.");
    const override = parseAmount(form.get(`override_${id}`));
    lines.push({
      customer_po_line_id: id,
      list_cost: listCost,
      override_discount_pct: override,
      override_note: str(form, `override_note_${id}`),
    });
  }
  const { data, error } = await supabase.rpc("ov_create_brand_po", {
    p_customer_po_id: poId,
    p_store_brand_account_id: str(form, "store_brand_account_id"),
    p_po_date: str(form, "po_date"),
    p_store_po_number: str(form, "store_po_number"),
    p_notes: str(form, "notes"),
    p_lines: lines,
  });
  if (error) back(here, dbMessage(error));
  redirect(`/brand-pos/${data}?ok=${encodeURIComponent("Brand PO created with discounts from the rules in force on its date.")}`);
}

export async function updateBrandPoLine(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = `/brand-pos/${str(form, "brand_po_id")}`;
  const listCost = parseAmount(form.get("list_cost"));
  if (!listCost) back(here, "Enter the list cost.");
  const { error } = await supabase.rpc("ov_update_brand_po_line", {
    p_line_id: str(form, "line_id"),
    p_list_cost: listCost,
    p_override_discount_pct: parseAmount(form.get("override_discount_pct")),
    p_override_note: str(form, "override_note"),
  });
  if (error) back(here, dbMessage(error));
  done(here, "Line updated.");
}

export async function updateBrandPoDetails(form: FormData) {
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

export async function receive(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const bpoId = str(form, "brand_po_id")!;
  const here = `/brand-pos/${bpoId}`;
  const lines = form
    .getAll("line")
    .map(String)
    .map((id) => ({ brand_po_line_id: id, quantity: Number.parseInt(str(form, `qty_${id}`) ?? "0", 10) || 0 }))
    .filter((l) => l.quantity > 0);
  const { data, error } = await supabase.rpc("ov_receive", {
    p_brand_po_id: bpoId,
    p_received_on: str(form, "received_on"),
    p_brand_invoice_number: str(form, "brand_invoice_number"),
    p_brand_invoice_shipping: parseAmount(form.get("brand_invoice_shipping")) ?? "0",
    p_brand_invoice_tax: parseAmount(form.get("brand_invoice_tax")) ?? "0",
    p_notes: str(form, "notes"),
    p_lines: lines,
  });
  if (error) back(here, dbMessage(error));
  redirect(`/receivings/${data}?ok=${encodeURIComponent("Received. Mark it shipped, then invoice it.")}`);
}

export async function closeBackOrder(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = str(form, "back") ?? "/back-orders";
  const { error } = await supabase.rpc("ov_close_back_order", {
    p_brand_po_line_id: str(form, "brand_po_line_id"),
    p_quantity: Number.parseInt(str(form, "quantity") ?? "0", 10),
    p_reason: str(form, "reason"),
    p_note: str(form, "note"),
    p_closed_on: str(form, "closed_on"),
  });
  if (error) back(here, dbMessage(error));
  done(here, "Back order closed.");
}

export async function ship(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const recId = str(form, "receiving_id")!;
  const { error } = await supabase.rpc("ov_ship_receiving", {
    p_receiving_id: recId,
    p_shipped_on: str(form, "shipped_on"),
    p_carrier: str(form, "carrier"),
    p_tracking_number: str(form, "tracking_number"),
    p_notes: str(form, "notes"),
  });
  if (error) back(`/receivings/${recId}`, dbMessage(error));
  done(`/receivings/${recId}`, "Marked shipped.");
}

export async function createInvoice(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const recId = str(form, "receiving_id")!;
  const { data, error } = await supabase.rpc("ov_create_invoice", {
    p_receiving_id: recId,
    p_invoice_date: str(form, "invoice_date"),
    p_shipping_amount: parseAmount(form.get("shipping_amount")) ?? "0",
    p_notes: str(form, "notes"),
  });
  if (error) back(`/receivings/${recId}`, dbMessage(error));
  const here = `/invoices/${data}`;
  const sent = await emailNewInvoice(data);
  if (!sent) done(here, "Invoice issued.");
  if ("error" in sent) {
    revalidatePath("/", "layout");
    back(here, `The invoice is issued, but wasn't emailed. ${sent.error}`);
  }
  done("/invoices", `Invoice issued and emailed to ${sent.sentTo}.`);
}

export async function sendInvoice(form: FormData) {
  await requireInternal();
  const id = str(form, "invoice_id")!;
  const here = `/invoices/${id}`;
  const sent = await emailInvoice(id, str(form, "to"), str(form, "message"));
  if ("error" in sent) {
    revalidatePath("/", "layout");
    back(here, `Not emailed. ${sent.error}`);
  }
  done("/invoices", `Invoice emailed to ${sent.sentTo}.`);
}

export async function updateInvoice(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "invoice_id")!;
  const { error } = await supabase.rpc("ov_update_invoice", {
    p_invoice_id: id,
    p_invoice_date: str(form, "invoice_date"),
    p_due_date: str(form, "due_date"),
    p_shipping_amount: parseAmount(form.get("shipping_amount")),
    p_notes: str(form, "notes"),
    p_lines: form
      .getAll("line")
      .map(String)
      .map((line) => ({ invoice_line_id: line, unit_price: parseAmount(form.get(`price_${line}`)) })),
  });
  if (error) back(`/invoices/${id}`, dbMessage(error));
  if (form.get("then") === "close") done("/invoices", `Invoice ${str(form, "invoice_number")} saved.`);
  done(`/invoices/${id}`, "Invoice saved.");
}

export async function createCreditNote(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const invId = str(form, "invoice_id")!;
  const here = `/invoices/${invId}`;
  const lines = form
    .getAll("line")
    .map(String)
    .map((id) => ({
      invoice_line_id: id,
      quantity: Number.parseInt(str(form, `qty_${id}`) ?? "0", 10) || 0,
      amount: parseAmount(form.get(`amount_${id}`)),
    }));
  const { error } = await supabase.rpc("ov_create_credit_note", {
    p_invoice_id: invId,
    p_credit_date: str(form, "credit_date"),
    p_reason: str(form, "reason"),
    p_note: str(form, "note"),
    p_shipping_amount: parseAmount(form.get("shipping_amount")) ?? "0",
    p_lines: lines,
  });
  if (error) back(here, dbMessage(error));
  done(here, "Credit note issued.");
}

export async function recordPayment(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const customerId = str(form, "customer_id");
  const here = `/payments?customer=${customerId}`;
  const amount = parseAmount(form.get("amount"));
  if (!amount) back(here, "Enter the payment amount.");
  const allocations = form
    .getAll("invoice")
    .map(String)
    .map((id) => ({ invoice_id: id, amount: parseAmount(form.get(`alloc_${id}`)) }))
    .filter((a) => a.amount);
  const { error } = await supabase.rpc("ov_record_customer_payment", {
    p_customer_id: customerId,
    p_received_on: str(form, "received_on"),
    p_method: str(form, "method"),
    p_amount: amount,
    p_card_surcharge: parseAmount(form.get("card_surcharge")) ?? "0",
    p_reference: str(form, "reference"),
    p_notes: str(form, "notes"),
    p_allocations: allocations,
  });
  if (error) back(here, dbMessage(error));
  done(here, "Payment recorded.");
}

export async function recordStorePayout(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const storeId = str(form, "store_id");
  const here = `/store-payouts?store=${storeId}`;
  const ids = form.getAll("profit_line").map(String);
  const { error } = await supabase.rpc("ov_record_store_payout", {
    p_store_id: storeId,
    p_paid_on: str(form, "paid_on"),
    p_method: str(form, "method"),
    p_reference: str(form, "reference"),
    p_notes: str(form, "notes"),
    p_profit_line_ids: ids,
  });
  if (error) back(here, dbMessage(error));
  done(here, "Store payout recorded.");
}

export async function clearOnlineProblem(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const { error } = await supabase.rpc("ov_clear_online_problem", { p_id: str(form, "id") });
  if (error) back("/payments", dbMessage(error));
  done("/payments", "Marked as handled.");
}
