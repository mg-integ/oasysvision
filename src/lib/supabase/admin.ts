import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseUrl } from "./env";

const adminKey = () => process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;

export const hasAdminKey = () => !!adminKey();

/**
 * Supabase with the server's secret key, which skips row-level security. Only for the pay page and Stripe's
 * webhook, where nobody is signed in, and only to call the ov_* functions made for them; and for
 * making logins and saving passwords (src/lib/users.ts and the welcome page), after checking who asks.
 */
export function createAdminClient() {
  const key = adminKey();
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return createClient(supabaseUrl(), key, { auth: { persistSession: false, autoRefreshToken: false } });
}
