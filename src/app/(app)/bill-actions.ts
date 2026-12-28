"use server";

import { requireInternal } from "@/lib/auth";
import { back, dbMessage, done, local, str } from "@/lib/actions";
import { readBill } from "@/lib/bills";
import { createClient } from "@/lib/supabase/server";

/** Marks one or more bill payments as paid to the brand. */
export async function payBills(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = local(str(form, "back"));
  const { data, error } = await supabase.rpc("ov_pay_bill_dues", {
    p_due_ids: form.getAll("due").map(String),
    p_paid_on: str(form, "paid_on"),
    p_reference: str(form, "reference"),
  });
  if (error) back(here, dbMessage(error));
  done(here, data === 1 ? "Bill marked paid." : `${data} bills marked paid.`);
}

export async function unpayBills(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = local(str(form, "back"));
  const { error } = await supabase.rpc("ov_unpay_bill_dues", { p_due_ids: form.getAll("due").map(String) });
  if (error) back(here, dbMessage(error));
  done(here, "Marked unpaid.");
}

export async function updateBill(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const id = str(form, "id")!;
  const here = `/bills/${id}`;
  const { error } = await supabase.rpc("ov_update_bill", { p_bill_id: id, p_bill: readBill(form, here) });
  if (error) back(here, dbMessage(error));
  done(here, "Bill saved.");
}
