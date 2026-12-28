-- Discounts per store and brand (owner, 28 Dec 2026): a discount changed on a brand PO is also saved as that
-- store's discount for that brand, so the next POs start from it. Other POs already made keep theirs.
-- Only a discount that was changed is saved: editing an old PO's profit must not bring back an old discount.
create or replace function public.ov_update_brand_po_pricing(
  p_brand_po_id uuid, p_brand_discount_pct numeric, p_customer_discount_pct numeric,
  p_profit_type public.profit_type, p_profit_value numeric)
returns void language plpgsql security definer set search_path = public as $$
declare v_old public.brand_pos;
begin
  perform public.ov_require_internal();
  select * into v_old from public.brand_pos where id = p_brand_po_id for update;
  if not found then raise exception 'That brand PO no longer exists'; end if;
  if exists (select 1 from public.customer_invoices i join public.receivings r on r.id = i.receiving_id
              where r.brand_po_id = p_brand_po_id) then
    raise exception 'This PO is already invoiced, so its pricing is locked';
  end if;
  update public.brand_pos set brand_discount_pct = p_brand_discount_pct,
         customer_discount_pct = p_customer_discount_pct, profit_type = p_profit_type, profit_value = p_profit_value
   where id = p_brand_po_id;
  -- Received but not yet invoiced lines take the new brand discount.
  -- (receiving_lines are history and never change, so the cost is worked out again at invoicing.)

  if p_brand_discount_pct is distinct from v_old.brand_discount_pct
     or p_customer_discount_pct is distinct from v_old.customer_discount_pct then
    update public.store_brand_accounts set
           brand_discount_pct = case when p_brand_discount_pct is distinct from v_old.brand_discount_pct
                                     then p_brand_discount_pct else brand_discount_pct end,
           customer_discount_pct = case when p_customer_discount_pct is distinct from v_old.customer_discount_pct
                                        then p_customer_discount_pct else customer_discount_pct end
     where id = v_old.store_brand_account_id;
  end if;
end $$;
