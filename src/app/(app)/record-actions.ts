"use server";

// Reference data: stores, manufacturers, brands, frames, customers, dated terms and settings.
// Row-level security in the database decides who may write each table.

import { requireInternal } from "@/lib/auth";
import { back, dbMessage, done, local, str } from "@/lib/actions";
import { emailFields, standardEmail, unknownField } from "@/lib/email";
import { parseAmount, parseDiscount } from "@/lib/money";
import { parseStateCaps } from "@/lib/pay";
import { NOUNS, type ListKind } from "@/lib/records";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

function path(form: FormData, fallback: string) {
  return str(form, "back") ?? fallback;
}

// ---- Any list -------------------------------------------------------------
/** Marks the ticked records active or inactive. */
export async function setActive(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = local(str(form, "here"));
  const kind = str(form, "kind") as ListKind;
  const active = str(form, "active") === "true";
  const ids = form.getAll("id").map(String);
  if (!Object.hasOwn(NOUNS, kind) || !ids.length) back(here, "Tick at least one to change.");
  const { data, error } = await supabase.rpc("ov_set_active", { p_kind: kind, p_ids: ids, p_active: active });
  if (error) back(here, dbMessage(error));
  if (!data) back(here, "Nothing was changed. It may have been deleted, or you don't have permission.");
  const [one, many] = NOUNS[kind];
  done(here, `${data} ${data === 1 ? one : many} marked ${active ? "active" : "inactive"}.`);
}

// ---- Stores ---------------------------------------------------------------
export async function saveStore(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "id");
  const row = {
    name: str(form, "name"),
    contact_name: str(form, "contact_name"),
    email: str(form, "email"),
    phone: str(form, "phone"),
    address: str(form, "address"),
    notes: str(form, "notes"),
  };
  if (!row.name) back(path(form, "/stores"), "Store name is required.");
  if (id) {
    const { error } = await supabase.from("stores").update(row).eq("id", id);
    if (error) back(`/stores/${id}`, dbMessage(error));
    done(`/stores/${id}`, "Store saved.");
  }
  const { data, error } = await supabase.from("stores").insert(row).select("id").single();
  if (error) back("/stores", dbMessage(error));
  redirect(`/stores/${data.id}?ok=${encodeURIComponent("Store added. Now add its brand accounts and terms.")}`);
}

export async function addBrandAccount(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const back_ = path(form, "/stores");
  const brandDisc = parseDiscount(form.get("brand_discount_pct"));
  const custDisc = parseDiscount(form.get("customer_discount_pct"));
  if (brandDisc === null || custDisc === null) back(back_, "Enter each discount as a number from 0 to 99.99.");
  const { error } = await supabase.from("store_brand_accounts").insert({
    store_id: str(form, "store_id"),
    brand_id: str(form, "brand_id"),
    account_number: str(form, "account_number"),
    brand_discount_pct: brandDisc,
    customer_discount_pct: custDisc,
    notes: str(form, "notes"),
  });
  if (error) back(back_, dbMessage(error));
  done(back_, "Brand account added.");
}

export async function addPayoutTerms(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const back_ = path(form, "/stores");
  const method = str(form, "method");
  const amount = parseAmount(form.get("value"));
  if (!amount) back(back_, "Enter the rate or flat fee as a number.");
  const { error } = await supabase.from("store_payout_terms").insert({
    store_id: str(form, "store_id"),
    method,
    rate_pct: method === "flat_per_frame" ? null : amount,
    flat_amount: method === "flat_per_frame" ? amount : null,
    starts_on: str(form, "starts_on"),
    ends_on: str(form, "ends_on"),
    note: str(form, "note"),
  });
  if (error) back(back_, dbMessage(error));
  done(back_, "Payout terms added. Orders already placed keep the terms saved on them.");
}

export async function addRebateShare(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const back_ = path(form, "/stores");
  const share = parseAmount(form.get("share_pct"));
  if (!share) back(back_, "Enter the rebate share as a number.");
  const { error } = await supabase.from("store_rebate_share_terms").insert({
    store_id: str(form, "store_id"),
    share_pct: share,
    starts_on: str(form, "starts_on"),
    ends_on: str(form, "ends_on"),
    note: str(form, "note"),
  });
  if (error) back(back_, dbMessage(error));
  done(back_, "Rebate share added.");
}

const DATED_TABLES = [
  "store_payout_terms",
  "store_rebate_share_terms",
  "customer_markup_terms",
  "partner_split_terms",
  "discount_rules",
] as const;

/** Ends dated terms on a date, so new terms can start after it. History is kept. */
export async function endTerms(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const back_ = path(form, "/");
  const table = str(form, "table") as (typeof DATED_TABLES)[number];
  if (!DATED_TABLES.includes(table)) back(back_, "Unknown terms.");
  const { error } = await supabase.from(table).update({ ends_on: str(form, "ends_on") }).eq("id", str(form, "id")!);
  if (error) back(back_, dbMessage(error));
  done(back_, "End date saved.");
}

// ---- Manufacturers ---------------------------------------------------------
export async function saveManufacturer(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "id");
  const row = {
    name: str(form, "name"),
    contact_name: str(form, "contact_name"),
    email: str(form, "email"),
    phone: str(form, "phone"),
    notes: str(form, "notes"),
  };
  const here = id ? `/manufacturers/${id}` : "/manufacturers";
  if (!row.name) back(here, "Manufacturer name is required.");
  const { error } = id
    ? await supabase.from("manufacturers").update(row).eq("id", id)
    : await supabase.from("manufacturers").insert(row);
  if (error) back(here, dbMessage(error));
  done(here, id ? "Manufacturer saved." : `${row.name} added. Set it on its brands under Brands and frames.`);
}

/** Sets the manufacturer of the ticked brands. */
export async function setBrandManufacturer(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = local(str(form, "here"));
  const choice = str(form, "manufacturer_id");
  const ids = form.getAll("id").map(String);
  if (!choice || !ids.length) back(here, "Tick the brands and choose a manufacturer.");
  const { data, error } = await supabase.rpc("ov_set_brand_manufacturer", {
    p_ids: ids,
    p_manufacturer_id: choice === "none" ? null : choice,
  });
  if (error) back(here, dbMessage(error));
  done(here, `Manufacturer ${choice === "none" ? "removed from" : "set on"} ${data} ${data === 1 ? "brand" : "brands"}.`);
}

// ---- Brands, frames, discount rules ----------------------------------------
export async function saveBrand(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "id");
  const row = {
    name: str(form, "name"),
    payment_terms: str(form, "payment_terms"),
    minimums: str(form, "minimums"),
    return_policy: str(form, "return_policy"),
    manufacturer_id: str(form, "manufacturer_id"),
    notes: str(form, "notes"),
  };
  if (!row.name) back(path(form, "/brands"), "Brand name is required.");
  if (id) {
    const { error } = await supabase.from("brands").update(row).eq("id", id);
    if (error) back(`/brands/${id}`, dbMessage(error));
    done(`/brands/${id}`, "Brand saved.");
  }
  const { data, error } = await supabase.from("brands").insert(row).select("id").single();
  if (error) back("/brands", dbMessage(error));
  redirect(`/brands/${data.id}?ok=${encodeURIComponent("Brand added.")}`);
}

export async function addFrame(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const back_ = path(form, "/brands");
  const { error } = await supabase.from("frames").insert({
    brand_id: str(form, "brand_id"),
    model: str(form, "model"),
    color: str(form, "color"),
    size: str(form, "size"),
    collection: str(form, "collection"),
    upc: str(form, "upc"),
  });
  if (error) back(back_, dbMessage(error));
  done(back_, "Frame added.");
}

export async function addDiscountRule(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const back_ = path(form, "/brands");
  const pctValue = parseAmount(form.get("discount_pct"));
  if (!pctValue) back(back_, "Enter the discount as a number.");
  const minQty = str(form, "min_quantity");
  const { error } = await supabase.from("discount_rules").insert({
    brand_id: str(form, "brand_id"),
    store_brand_account_id: str(form, "store_brand_account_id"),
    rule_type: str(form, "rule_type"),
    name: str(form, "name"),
    collection: str(form, "collection"),
    min_quantity: minQty ? Number.parseInt(minQty, 10) : null,
    discount_pct: pctValue,
    stack_order: Number.parseInt(str(form, "stack_order") ?? "1", 10),
    starts_on: str(form, "starts_on"),
    ends_on: str(form, "ends_on"),
    note: str(form, "note"),
  });
  if (error) back(back_, dbMessage(error));
  done(back_, "Discount rule added. It applies to brand POs dated within its dates; past POs keep their saved discount.");
}

// ---- Customers -------------------------------------------------------------
export async function saveCustomer(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "id");
  const row = {
    company_name: str(form, "company_name"),
    contact_name: str(form, "contact_name"),
    email: str(form, "email"),
    phone: str(form, "phone"),
    billing_address: str(form, "billing_address"),
    shipping_address: str(form, "shipping_address"),
    ship_to_state: str(form, "ship_to_state")?.toUpperCase() ?? null,
    tax_id: str(form, "tax_id"),
    resale_certificate_number: str(form, "resale_certificate_number"),
    payment_terms_days: Number.parseInt(str(form, "payment_terms_days") ?? "30", 10),
    notes: str(form, "notes"),
  };
  if (!row.company_name) back(path(form, "/customers"), "Company name is required.");
  if (id) {
    const { error } = await supabase.from("customers").update(row).eq("id", id);
    if (error) back(`/customers/${id}`, dbMessage(error));
    done(`/customers/${id}`, "Customer saved.");
  }
  const { data, error } = await supabase.from("customers").insert(row).select("id").single();
  if (error) back("/customers", dbMessage(error));
  redirect(`/customers/${data.id}?ok=${encodeURIComponent("Customer added. Now add their markup.")}`);
}

export async function addMarkup(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const back_ = path(form, "/customers");
  const markup = parseAmount(form.get("markup_pct"));
  if (!markup) back(back_, "Enter the markup as a number.");
  const { error } = await supabase.from("customer_markup_terms").insert({
    customer_id: str(form, "customer_id"),
    markup_pct: markup,
    starts_on: str(form, "starts_on"),
    ends_on: str(form, "ends_on"),
    note: str(form, "note"),
  });
  if (error) back(back_, dbMessage(error));
  done(back_, "Markup added.");
}

// ---- Settings --------------------------------------------------------------
export async function saveCompany(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const { error } = await supabase
    .from("company_settings")
    .update({
      company_name: str(form, "company_name") ?? "Oasys Vision",
      address: str(form, "address"),
      phone: str(form, "phone"),
      email: str(form, "email"),
      website: str(form, "website"),
      payment_instructions: str(form, "payment_instructions"),
    })
    .eq("id", str(form, "id")!);
  if (error) back("/settings", dbMessage(error));
  done("/settings", "Company details saved.");
}

export async function saveInvoiceEmail(form: FormData) {
  await requireInternal();
  // The standard wording is kept as empty, so it can still improve with the app.
  const wording = (name: keyof typeof standardEmail) => {
    const text = str(form, name)?.replace(/\r\n/g, "\n") ?? null;
    const unknown = unknownField(text);
    if (unknown) back("/settings", `${unknown} can't be filled in. Use only ${emailFields.join(", ")}.`);
    return text === standardEmail[name] ? null : text;
  };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_settings")
    .update({
      auto_email_invoices: form.get("auto_email_invoices") === "on",
      invoice_email_subject: wording("subject"),
      invoice_email_message: wording("message"),
      invoice_email_closing: wording("closing"),
    })
    .eq("id", str(form, "id")!)
    .select("id");
  if (error) back("/settings", dbMessage(error));
  if (!data?.length) back("/settings", "Only the owner or partner can change these.");
  done("/settings", "Invoice email saved.");
}

export async function saveOnlinePayments(form: FormData) {
  await requireInternal();
  const enabled = form.get("online_payments_enabled") === "on";
  const state = str(form, "home_state")?.toUpperCase() ?? null;
  const pct = parseAmount(form.get("card_cost_pct"));
  const fixed = parseAmount(form.get("card_cost_fixed"));
  const caps = parseStateCaps(str(form, "card_fee_state_caps") ?? "");
  if (state && !/^[A-Z]{2}$/.test(state)) back("/settings", "Enter your state as two letters, like NY.");
  if (enabled && !state) back("/settings", "Enter your state first. Its rules decide the card fee.");
  if (!pct || !fixed) back("/settings", "Enter Stripe's card rate and the amount per payment.");
  if (!caps) back("/settings", "Write the state limits like this: CT 0, CO 2");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_settings")
    .update({
      online_payments_enabled: enabled,
      home_state: state,
      card_cost_pct: pct,
      card_cost_fixed: fixed,
      card_fee_state_caps: caps,
      cards_without_fee: form.get("cards_without_fee") === "on",
    })
    .eq("id", str(form, "id")!)
    .select("id");
  if (error) back("/settings", dbMessage(error));
  if (!data?.length) back("/settings", "Only the owner or partner can change these.");
  done("/settings", "Online payment settings saved.");
}

export async function addSplit(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const owner = parseAmount(form.get("owner_pct"));
  if (!owner) back("/settings", "Enter the owner's percentage.");
  // Partner gets the rest, worked out exactly in the database check (owner + partner = 100).
  const partner = parseAmount(form.get("partner_pct"));
  const { error } = await supabase.from("partner_split_terms").insert({
    owner_pct: owner,
    partner_pct: partner,
    starts_on: str(form, "starts_on"),
    ends_on: str(form, "ends_on"),
    note: str(form, "note"),
  });
  if (error) {
    back("/settings", error.message.includes("check") ? "Owner and partner must add up to 100%." : dbMessage(error));
  }
  done("/settings", "Owner and partner split added.");
}

export async function setRole(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const { error, count } = await supabase
    .from("profiles")
    .update({ role: str(form, "role") }, { count: "exact" })
    .eq("id", str(form, "id")!);
  if (error) back("/settings", dbMessage(error));
  if (!count) back("/settings", "Only the owner or partner can change roles.");
  const storeId = str(form, "store_id");
  if (str(form, "role") === "store_viewer" && storeId) {
    await supabase.from("user_store_access").upsert({ user_id: str(form, "id"), store_id: storeId }, { onConflict: "user_id,store_id" });
  }
  done("/settings", "Role saved.");
}
