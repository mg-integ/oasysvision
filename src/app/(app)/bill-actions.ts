"use server";

import { requireInternal } from "@/lib/auth";
import { back, dbMessage, done, local, str } from "@/lib/actions";
import { readBill } from "@/lib/bills";
import { createClient } from "@/lib/supabase/server";

/** The rows a form is about: one bill's own form, or the ticked rows. */
function picked(form: FormData) {
  return { ids: [...form.getAll("due"), ...form.getAll("target")].map(String), here: local(str(form, "back") ?? str(form, "here")) };
}

/** Marks one or more bill payments as paid to the brand. */
export async function payBills(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const { ids, here } = picked(form);
  const { data, error } = await supabase.rpc("ov_pay_bill_dues", {
    p_due_ids: ids,
    p_paid_on: str(form, "paid_on"),
    p_reference: str(form, "reference"),
  });
  if (error) back(here, dbMessage(error));
  done(here, data === 1 ? "Bill marked paid." : `${data} bills marked paid.`);
}

export async function unpayBills(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const { ids, here } = picked(form);
  const { data, error } = await supabase.rpc("ov_unpay_bill_dues", { p_due_ids: ids });
  if (error) back(here, dbMessage(error));
  done(here, data === 1 ? "Bill marked unpaid." : `${data} bills marked unpaid.`);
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
