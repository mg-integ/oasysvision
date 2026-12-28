import { periodName, type CapPeriod, type CapUsage } from "@/lib/caps";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;

/** The period a day falls in, named for the screen. */
export async function capPeriod(supabase: Client, on: string): Promise<{ period: CapPeriod; name: string }> {
  const { data, error } = await supabase.rpc("ov_cap_period", { p_on: on }).single();
  if (error) throw new Error(error.message);
  const p = data as { period: CapPeriod; starts_on: string };
  return { period: p.period, name: periodName(p.period, p.starts_on) };
}

/** Caps and what was ordered, for every account or only one store's or brand's. */
export async function capUsage(supabase: Client, on: string, only?: { store_id: string } | { brand_id: string }): Promise<CapUsage[]> {
  let q = supabase.rpc("ov_cap_usage", { p_on: on });
  if (only) q = q.match(only);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as CapUsage[];
}
