"use server";

// Shipments to customers, made from invoices, and the list of shipping methods.

import { revalidatePath } from "next/cache";
import { requireInternal } from "@/lib/auth";
import { back, dbMessage, done, str } from "@/lib/actions";
import { createClient } from "@/lib/supabase/server";

export async function createShipment(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ov_create_customer_shipment", {
    p_invoice_ids: form.getAll("invoice").map(String),
    p_shipped_on: str(form, "shipped_on"),
    p_shipping_method: str(form, "shipping_method"),
    p_tracking_number: str(form, "tracking_number"),
    p_notes: str(form, "notes"),
  });
  if (error) back("/shipments", dbMessage(error));
  done(`/shipments/${data}`, "Shipment created.");
}

export async function updateShipment(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "id")!;
  const here = `/shipments/${id}`;
  const method = str(form, "shipping_method");
  if (!method) back(here, "Choose a shipping method.");
  const { error } = await supabase
    .from("customer_shipments")
    .update({
      shipped_on: str(form, "shipped_on"),
      shipping_method: method,
      tracking_number: str(form, "tracking_number"),
      notes: str(form, "notes"),
    })
    .eq("id", id);
  if (error) back(here, dbMessage(error));
  done(here, "Shipment saved.");
}

// These two are called from a form being filled in, so they return the error instead of leaving the page.

export async function addShippingMethod(name: string): Promise<{ error?: string }> {
  await requireInternal();
  const clean = name.trim();
  if (!clean) return { error: "Type the method's name." };
  const supabase = await createClient();
  const { error } = await supabase.from("shipping_methods").insert({ name: clean });
  if (error) return { error: dbMessage(error) };
  revalidatePath("/shipments", "layout");
  return {};
}

export async function deleteShippingMethod(id: string): Promise<{ error?: string }> {
  await requireInternal();
  const supabase = await createClient();
  const { error } = await supabase.from("shipping_methods").delete().eq("id", id);
  if (error) return { error: dbMessage(error) };
  revalidatePath("/shipments", "layout");
  return {};
}
