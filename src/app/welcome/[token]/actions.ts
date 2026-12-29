"use server";

import { redirect } from "next/navigation";
import { back } from "@/lib/actions";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { hashToken } from "@/lib/users";

/** Nobody is signed in here: the link's token is what gives access, and only to its own login. */
export async function setPassword(form: FormData) {
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  const here = `/welcome/${encodeURIComponent(token)}`;
  if (password.length < 10) back(here, "Use at least 10 characters.");
  if (password !== String(form.get("again") ?? "")) back(here, "The two passwords aren't the same.");

  const admin = createAdminClient();
  const { data: person } = await admin.rpc("ov_user_link", { p_token_hash: hashToken(token) }).maybeSingle<{ user_id: string; email: string }>();
  if (!person) redirect(here);
  const { error } = await admin.auth.admin.updateUserById(person.user_id, { password, email_confirm: true });
  if (error) back(here, error.message);
  await admin.rpc("ov_use_user_link", { p_token_hash: hashToken(token) });

  const supabase = await createClient();
  const { error: signInError } = await supabase.auth.signInWithPassword({ email: person.email, password });
  if (signInError) redirect(`/login?ok=${encodeURIComponent("Password saved. Sign in with it.")}`);
  redirect("/");
}
