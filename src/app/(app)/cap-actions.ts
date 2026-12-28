"use server";

// Ordering caps per store and brand. The database refuses a brand PO that goes over (ov_submit_brand_po).

import { requireInternal } from "@/lib/auth";
import { back, dbMessage, done, local, str } from "@/lib/actions";
import { CAP_PERIODS, parseCap } from "@/lib/caps";
import { createClient } from "@/lib/supabase/server";

/** Saves the caps that were changed on the page, leaving the rest as they are. */
export async function saveCaps(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = local(str(form, "back"));
  const caps: { account_id: string; cap: number | null }[] = [];
  for (const id of form.getAll("account").map(String)) {
    const typed = str(form, `cap_${id}`);
    if (typed === str(form, `was_${id}`)) continue;
    const cap = parseCap(typed);
    if (cap === undefined) back(here, `"${typed}" is not a whole number of pieces. Nothing was saved.`);
    caps.push({ account_id: id, cap: cap! });
  }
  if (!caps.length) back(here, "No caps were changed.", "ok");
  const { data, error } = await supabase.rpc("ov_save_caps", { p_caps: caps });
  if (error) back(here, dbMessage(error));
  done(here, `${data} cap${data === 1 ? "" : "s"} saved.`);
}

export async function saveCapPeriod(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = local(str(form, "back"));
  const period = str(form, "period") ?? "";
  if (!Object.hasOwn(CAP_PERIODS, period)) back(here, "Choose a period.");
  const { data, error } = await supabase.from("company_settings").update({ order_cap_period: period }).eq("singleton", true).select("id");
  if (error) back(here, dbMessage(error));
  if (!data?.length) back(here, "Only the owner or partner can change the period.");
  done(here, `Caps now count pieces per ${period}.`);
}

/** Lets one brand PO go over its cap. */
export async function allowOverCap(form: FormData) {
  await requireInternal();
  const supabase = await createClient();
  const here = `/brand-pos/${str(form, "brand_po_id")}`;
  const { error } = await supabase.rpc("ov_allow_over_cap", { p_brand_po_id: str(form, "brand_po_id"), p_note: str(form, "note") });
  if (error) back(here, dbMessage(error));
  done(here, "Allowed over the cap. You can now download the file and send it.");
}
