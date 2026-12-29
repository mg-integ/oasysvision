"use server";

import { back, dbMessage, done, str } from "@/lib/actions";
import { isAdmin, requireInternal, type Role } from "@/lib/auth";
import { parseRecipients } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { sendUserLink, usersReady } from "@/lib/users";

// The server's key skips the database's own rules, so every action here checks the caller first.
async function requireAdmin() {
  const profile = await requireInternal();
  if (!isAdmin(profile)) back("/users", "Only the owner or partner can do that.");
  return profile;
}

const nameOf = (p: { full_name: string | null; email: string | null }) => p.full_name || p.email || "Someone";

export async function addUser(form: FormData) {
  const me = await requireAdmin();
  if (!usersReady()) back("/users", "Adding users needs the office mailbox and the server key to be connected.");
  const name = str(form, "full_name");
  const role = str(form, "role") as Role;
  const parsed = parseRecipients(str(form, "email"));
  if ("error" in parsed) back("/users", str(form, "email") ? parsed.error : "Type their email address.");
  if (parsed.to.length !== 1) back("/users", "Add one person at a time.");
  if (!name) back("/users", "Type their name.");
  if (!["owner", "partner", "staff"].includes(role)) back("/users", "Pick a role.");

  const email = parsed.to[0].toLowerCase();
  const { data, error } = await createAdminClient().auth.admin.createUser({ email, user_metadata: { full_name: name } });
  if (error) {
    back("/users", error.code === "email_exists" ? `${email} already has a login. Change its role in the list below.` : error.message);
  }
  // As the signed-in person, so the audit history shows who gave access.
  const supabase = await createClient();
  const { data: saved, error: roleError } = await supabase
    .from("profiles")
    .update({ role, invited_at: new Date().toISOString() })
    .eq("id", data.user.id)
    .select("id");
  if (roleError || !saved.length) {
    back("/users", `${name} was added without access. Set the role in the list below. ${dbMessage(roleError)}`.trim());
  }
  const problem = await sendUserLink(data.user.id, nameOf(me));
  if (problem) back("/users", `${name} was added, but the email didn't go out. ${problem} Use "Send link again" to retry.`);
  done("/users", `${name} was added. We emailed ${email} a link to set a password.`);
}

export async function sendLink(form: FormData) {
  const me = await requireAdmin();
  if (!usersReady()) back("/users", "Sending links needs the office mailbox and the server key to be connected.");
  const supabase = await createClient();
  const { data: person } = await supabase.from("profiles").select("full_name, email, role").eq("id", str(form, "id")!).maybeSingle();
  if (!person) back("/users", "That person wasn't found.");
  if (person.role === "pending") back("/users", "Give them a role first.");
  const problem = await sendUserLink(str(form, "id")!, nameOf(me));
  if (problem) back("/users", `The email didn't go out. ${problem}`);
  done("/users", `We emailed ${person.email} a link to set a password.`);
}

export async function setRole(form: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  const id = str(form, "id")!;
  const role = str(form, "role");
  const storeId = str(form, "store_id");
  if (role === "store_viewer" && !storeId) back("/users", "Pick the store for a store viewer.");
  const { data, error } = await supabase.from("profiles").update({ role }).eq("id", id).select("id");
  if (error) back("/users", dbMessage(error));
  if (!data.length) back("/users", "That person wasn't found.");
  // Only a store viewer keeps a link to a store, and only to the one picked.
  let drop = supabase.from("user_store_access").delete().eq("user_id", id);
  if (role === "store_viewer") drop = drop.neq("store_id", storeId!);
  const { error: dropError } = await drop;
  if (dropError) back("/users", dbMessage(dropError));
  if (role === "store_viewer") {
    const { error: storeError } = await supabase
      .from("user_store_access")
      .upsert({ user_id: id, store_id: storeId }, { onConflict: "user_id,store_id" });
    if (storeError) back("/users", dbMessage(storeError));
  }
  done("/users", role === "pending" ? "Access removed." : "Role saved.");
}
