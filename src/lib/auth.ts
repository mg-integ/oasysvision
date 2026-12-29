import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Role = "pending" | "owner" | "partner" | "staff" | "store_viewer";
export type Profile = { id: string; full_name: string | null; email: string | null; role: Role };

export async function getProfile(): Promise<Profile | null> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;
  const { data } = await supabase.from("profiles").select("id, full_name, email, role").eq("id", userId).single();
  return (data as Profile) ?? null;
}

/** For pages and actions used by the owner, partner and staff. The database enforces the same rule. */
export async function requireInternal(): Promise<Profile> {
  const profile = await getProfile();
  if (!profile) redirect("/login");
  if (!["owner", "partner", "staff"].includes(profile.role)) redirect("/no-access");
  return profile;
}

export function isAdmin(profile: Profile): boolean {
  return profile.role === "owner" || profile.role === "partner";
}
