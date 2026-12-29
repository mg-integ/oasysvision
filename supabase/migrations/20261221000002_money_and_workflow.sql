-- Oasys Vision stage 1: money functions and order workflow.
-- All money maths runs here, in exact numeric. The app calls these functions and shows results as text.

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------
create or replace function public.ov_current_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.ov_is_internal() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('owner', 'partner', 'staff') from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.ov_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('owner', 'partner') from public.profiles where id = auth.uid()), false)
$$;

-- Workflow functions run as their owner, so they check the caller themselves.
-- Calls through the Supabase API arrive as the "authenticator" login; anything else is a direct
-- database connection by an administrator (migrations, seed, tests), which is trusted.
create or replace function public.ov_require_internal() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if session_user = 'authenticator' and not public.ov_is_internal() then
    raise exception 'Only the owner, partner or staff can do this' using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Pure money functions
-- ---------------------------------------------------------------------------

-- Discounts apply one after another: 20% then 10% off 100 = 72.
create or replace function public.ov_apply_discounts(p_amount numeric, p_pcts numeric[])
returns numeric language plpgsql immutable as $$
declare
  v numeric := p_amount;
  p numeric;
begin
  if p_pcts is not null then
    foreach p in array p_pcts loop
      v := v * (1 - p / 100);
    end loop;
  end if;
  return v;
end $$;

-- Combined percentage of a stack, e.g. {20,10} -> 28.
create or replace function public.ov_combined_discount_pct(p_pcts numeric[])
returns numeric language sql immutable as $$
  select round(100 - public.ov_apply_discounts(100, p_pcts), 4)
$$;

-- Store payout for one line, from saved terms.
--   profit_pct:      rate x profit (never below zero)
--   list_cost_pct:   rate x list cost x quantity
--   flat_per_frame:  flat amount x quantity
create or replace function public.ov_store_payout(
  p_method public.payout_method, p_rate_pct numeric, p_flat numeric,
  p_quantity integer, p_list_cost numeric, p_profit numeric)
returns numeric language plpgsql immutable as $$
begin
  return case p_method
    when 'profit_pct' then greatest(0, round(p_profit * p_rate_pct / 100, 2))
    when 'list_cost_pct' then round(p_list_cost * p_quantity * p_rate_pct / 100, 2)
    when 'flat_per_frame' then round(p_flat * p_quantity, 2)
  end;
end $$;

-- Owner's part of Oasys Vision's share. The partner gets the rest, so the two always add up exactly.
create or replace function public.ov_owner_share(p_oasys_share numeric, p_owner_pct numeric)
returns numeric language sql immutable as $$
  select round(p_oasys_share * p_owner_pct / 100, 2)
$$;

-- Customer price per frame: list cost plus the saved markup, rounded half-up to the cent.
create or replace function public.ov_customer_unit_price(p_list_cost numeric, p_markup_pct numeric)
returns numeric language sql immutable as $$
  select round(p_list_cost * (1 + p_markup_pct / 100), 2)
$$;

-- ---------------------------------------------------------------------------
-- Dated term lookups (the term in force on a date)
-- ---------------------------------------------------------------------------
create or replace function public.ov_in_force(p_starts date, p_ends date, p_on date)
returns boolean language sql immutable as $$
  select p_starts <= p_on and (p_ends is null or p_ends >= p_on)
$$;

-- Discount rules for one frame on a brand PO: brand, date (brand PO date), store account,
-- collection and volume (all frames on the whole brand PO, owner decision 21 Dec 2026).
create or replace function public.ov_discount_rules_for(
  p_store_brand_account_id uuid, p_frame_id uuid, p_on date, p_po_quantity integer)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'rule_id', r.id, 'name', r.name, 'type', r.rule_type,
           'discount_pct', r.discount_pct, 'stack_order', r.stack_order)
         order by r.stack_order, r.created_at, r.id), '[]'::jsonb)
  from public.discount_rules r
  join public.store_brand_accounts a on a.id = p_store_brand_account_id
  join public.frames f on f.id = p_frame_id
  where r.active
    and r.brand_id = a.brand_id
    and public.ov_in_force(r.starts_on, r.ends_on, p_on)
    and (r.store_brand_account_id is null or r.store_brand_account_id = a.id)
    and (r.collection is null or r.collection = f.collection)
    and (r.min_quantity is null or p_po_quantity >= r.min_quantity)
$$;

create or replace function public.ov_jsonb_pcts(p_rules jsonb)
returns numeric[] language sql immutable as $$
  select coalesce(array_agg((e->>'discount_pct')::numeric order by ord), '{}')
  from jsonb_array_elements(p_rules) with ordinality as t(e, ord)
$$;

-- ---------------------------------------------------------------------------
-- Gap-free numbers
-- ---------------------------------------------------------------------------
create or replace function public.ov_next_number(p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare v_prefix text; v_value bigint;
begin
  update public.number_sequences set next_value = next_value + 1, updated_at = now()
   where name = p_name
   returning prefix, next_value - 1 into v_prefix, v_value;
  if v_value is null then raise exception 'Unknown number sequence %', p_name; end if;
  return v_prefix || v_value;
end $$;

-- ---------------------------------------------------------------------------
-- Customer POs
-- ---------------------------------------------------------------------------

-- Adds one line, copying the store's payout, rebate-share and the owner/partner split in force on the
-- customer PO date.
create or replace function public.ov_add_customer_po_line(
  p_customer_po_id uuid, p_frame_id uuid, p_quantity integer, p_store_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_po public.customer_pos;
  v_pay public.store_payout_terms;
  v_reb public.store_rebate_share_terms;
  v_split public.partner_split_terms;
  v_id uuid;
begin
  perform public.ov_require_internal();
  select * into v_po from public.customer_pos where id = p_customer_po_id;
  if not found then raise exception 'Customer PO not found'; end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Quantity must be more than zero'; end if;

  select * into v_pay from public.store_payout_terms
   where store_id = p_store_id and public.ov_in_force(starts_on, ends_on, v_po.po_date);
  if not found then
    raise exception 'The store has no payout terms in force on %', v_po.po_date;
  end if;
  select * into v_reb from public.store_rebate_share_terms
   where store_id = p_store_id and public.ov_in_force(starts_on, ends_on, v_po.po_date);
  if not found then
    raise exception 'The store has no rebate share in force on %', v_po.po_date;
  end if;
  select * into v_split from public.partner_split_terms
   where public.ov_in_force(starts_on, ends_on, v_po.po_date);
  if not found then
    raise exception 'No owner/partner split is in force on %', v_po.po_date;
  end if;

  insert into public.customer_po_lines (
    customer_po_id, frame_id, quantity, store_id,
    payout_method, payout_rate_pct, payout_flat_amount, payout_terms_id,
    rebate_share_pct, rebate_share_terms_id,
    owner_pct, partner_pct, partner_split_terms_id)
  values (
    p_customer_po_id, p_frame_id, p_quantity, p_store_id,
    v_pay.method, v_pay.rate_pct, v_pay.flat_amount, v_pay.id,
    v_reb.share_pct, v_reb.id,
    v_split.owner_pct, v_split.partner_pct, v_split.id)
  returning id into v_id;
  return v_id;
end $$;

-- p_lines: [{"frame_id": uuid, "quantity": int, "store_id": uuid}, ...]
create or replace function public.ov_create_customer_po(
  p_customer_id uuid, p_po_number text, p_po_date date,
  p_ship_to_address text, p_ship_to_state text, p_notes text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_markup public.customer_markup_terms;
  v_id uuid;
  v_line jsonb;
begin
  perform public.ov_require_internal();
  if coalesce(btrim(p_po_number), '') = '' then raise exception 'Customer PO number is required'; end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one line'; end if;

  select * into v_markup from public.customer_markup_terms
   where customer_id = p_customer_id and public.ov_in_force(starts_on, ends_on, p_po_date);
  if not found then
    raise exception 'The customer has no markup in force on %', p_po_date;
  end if;

  insert into public.customer_pos (customer_id, po_number, po_date, ship_to_address, ship_to_state,
                                   markup_pct, markup_terms_id, notes)
  values (p_customer_id, btrim(p_po_number), p_po_date, p_ship_to_address, upper(btrim(p_ship_to_state)),
          v_markup.markup_pct, v_markup.id, p_notes)
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    perform public.ov_add_customer_po_line(v_id, (v_line->>'frame_id')::uuid,
              (v_line->>'quantity')::integer, (v_line->>'store_id')::uuid);
  end loop;
  return v_id;
end $$;

-- Saved terms never change once written.
create or replace function public.ov_lock_saved_terms() returns trigger
language plpgsql as $$
begin
  if tg_table_name = 'customer_pos' then
    if new.markup_pct is distinct from old.markup_pct or new.po_date is distinct from old.po_date
       or new.customer_id is distinct from old.customer_id or new.markup_terms_id is distinct from old.markup_terms_id then
      raise exception 'A customer PO''s date, customer and saved markup cannot change';
    end if;
  elsif tg_table_name = 'customer_po_lines' then
    if (new.payout_method, new.payout_rate_pct, new.payout_flat_amount, new.rebate_share_pct,
        new.owner_pct, new.partner_pct, new.store_id, new.frame_id, new.customer_po_id)
       is distinct from
       (old.payout_method, old.payout_rate_pct, old.payout_flat_amount, old.rebate_share_pct,
        old.owner_pct, old.partner_pct, old.store_id, old.frame_id, old.customer_po_id) then
      raise exception 'Saved terms on a customer PO line cannot change';
    end if;
    if new.quantity <> old.quantity and exists (select 1 from public.brand_po_lines where customer_po_line_id = old.id) then
      raise exception 'Quantity cannot change once the line is on a brand PO';
    end if;
  end if;
  return new;
end $$;

create trigger lock_saved_terms before update on public.customer_pos
  for each row execute function public.ov_lock_saved_terms();
create trigger lock_saved_terms before update on public.customer_po_lines
  for each row execute function public.ov_lock_saved_terms();

-- ---------------------------------------------------------------------------
-- Brand POs
-- ---------------------------------------------------------------------------

-- Works out a brand PO line's discount and net cost from its saved rules or override.
create or replace function public.ov_price_brand_po_line(p_line public.brand_po_lines)
returns public.brand_po_lines language plpgsql immutable as $$
declare v_pcts numeric[];
begin
  if p_line.discount_overridden then
    v_pcts := array[p_line.override_discount_pct];
  else
    v_pcts := public.ov_jsonb_pcts(p_line.rule_discounts);
  end if;
  p_line.effective_discount_pct := public.ov_combined_discount_pct(v_pcts);
  p_line.net_unit_cost := round(public.ov_apply_discounts(p_line.list_cost, v_pcts), 4);
  return p_line;
end $$;

-- p_lines: [{"customer_po_line_id": uuid, "list_cost": "120.00",
--            "override_discount_pct": "18" | null, "override_note": text | null}, ...]
create or replace function public.ov_create_brand_po(
  p_customer_po_id uuid, p_store_brand_account_id uuid, p_po_date date,
  p_store_po_number text, p_notes text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_acct public.store_brand_accounts;
  v_id uuid;
  v_total integer;
  v_line jsonb;
  v_cpl public.customer_po_lines;
  v_bpl public.brand_po_lines;
begin
  perform public.ov_require_internal();
  select * into v_acct from public.store_brand_accounts where id = p_store_brand_account_id;
  if not found then raise exception 'Store brand account not found'; end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one line'; end if;
  if p_po_date is null then raise exception 'Brand PO date is required'; end if;

  -- Volume minimums count every frame on this brand PO.
  select sum(l.quantity) into v_total
    from jsonb_array_elements(p_lines) e
    join public.customer_po_lines l on l.id = (e->>'customer_po_line_id')::uuid;

  insert into public.brand_pos (our_po_number, store_po_number, customer_po_id, store_brand_account_id,
                                store_id, brand_id, po_date, notes)
  values (public.ov_next_number('brand_po'), nullif(btrim(p_store_po_number), ''), p_customer_po_id,
          v_acct.id, v_acct.store_id, v_acct.brand_id, p_po_date, p_notes)
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    select * into v_cpl from public.customer_po_lines where id = (v_line->>'customer_po_line_id')::uuid;
    if not found or v_cpl.customer_po_id <> p_customer_po_id then
      raise exception 'A line does not belong to this customer PO';
    end if;
    if v_cpl.store_id <> v_acct.store_id then
      raise exception 'A line is assigned to a different store';
    end if;
    if (select brand_id from public.frames where id = v_cpl.frame_id) <> v_acct.brand_id then
      raise exception 'A line''s frame is not from this brand';
    end if;
    if exists (select 1 from public.brand_po_lines where customer_po_line_id = v_cpl.id) then
      raise exception 'A line is already on a brand PO';
    end if;
    if (v_line->>'list_cost') is null or (v_line->>'list_cost')::numeric < 0 then
      raise exception 'Every line needs its list cost from the brand PO';
    end if;

    v_bpl := null;
    v_bpl.brand_po_id := v_id;
    v_bpl.customer_po_line_id := v_cpl.id;
    v_bpl.frame_id := v_cpl.frame_id;
    v_bpl.qty_ordered := v_cpl.quantity;
    v_bpl.list_cost := (v_line->>'list_cost')::numeric;
    v_bpl.rule_discounts := public.ov_discount_rules_for(v_acct.id, v_cpl.frame_id, p_po_date, v_total);
    v_bpl.override_discount_pct := nullif(v_line->>'override_discount_pct', '')::numeric;
    v_bpl.override_note := nullif(btrim(v_line->>'override_note'), '');
    v_bpl.discount_overridden := v_bpl.override_discount_pct is not null;
    if v_bpl.discount_overridden and v_bpl.override_note is null then
      raise exception 'A discount override needs a note';
    end if;
    v_bpl := public.ov_price_brand_po_line(v_bpl);

    insert into public.brand_po_lines (brand_po_id, customer_po_line_id, frame_id, qty_ordered, list_cost,
      rule_discounts, discount_overridden, override_discount_pct, override_note,
      effective_discount_pct, net_unit_cost)
    values (v_bpl.brand_po_id, v_bpl.customer_po_line_id, v_bpl.frame_id, v_bpl.qty_ordered, v_bpl.list_cost,
      v_bpl.rule_discounts, v_bpl.discount_overridden, v_bpl.override_discount_pct, v_bpl.override_note,
      v_bpl.effective_discount_pct, v_bpl.net_unit_cost);
  end loop;
  return v_id;
end $$;

-- Correct a line's list cost or override before anything is received on it.
create or replace function public.ov_update_brand_po_line(
  p_line_id uuid, p_list_cost numeric, p_override_discount_pct numeric, p_override_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v public.brand_po_lines;
begin
  perform public.ov_require_internal();
  select * into v from public.brand_po_lines where id = p_line_id for update;
  if not found then raise exception 'Brand PO line not found'; end if;
  if v.qty_received > 0 then raise exception 'Prices are locked once frames are received'; end if;
  v.list_cost := p_list_cost;
  v.override_discount_pct := p_override_discount_pct;
  v.override_note := nullif(btrim(p_override_note), '');
  v.discount_overridden := p_override_discount_pct is not null;
  if v.discount_overridden and v.override_note is null then
    raise exception 'A discount override needs a note';
  end if;
  v := public.ov_price_brand_po_line(v);
  update public.brand_po_lines set list_cost = v.list_cost, override_discount_pct = v.override_discount_pct,
    override_note = v.override_note, discount_overridden = v.discount_overridden,
    effective_discount_pct = v.effective_discount_pct, net_unit_cost = v.net_unit_cost
   where id = p_line_id;
end $$;

create or replace function public.ov_lock_brand_po_line_prices() returns trigger
language plpgsql as $$
begin
  if old.qty_received > 0 and
     (new.list_cost, new.rule_discounts, new.discount_overridden, new.override_discount_pct,
      new.effective_discount_pct, new.net_unit_cost, new.qty_ordered, new.frame_id)
     is distinct from
     (old.list_cost, old.rule_discounts, old.discount_overridden, old.override_discount_pct,
      old.effective_discount_pct, old.net_unit_cost, old.qty_ordered, old.frame_id) then
    raise exception 'Prices are locked once frames are received';
  end if;
  return new;
end $$;

create trigger lock_prices before update on public.brand_po_lines
  for each row execute function public.ov_lock_brand_po_line_prices();

-- New until the first receiving; Partially received while any quantity is open; closed when every
-- line is received, cancelled or closed short.
create or replace function public.ov_refresh_brand_po_status(p_brand_po_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_status public.brand_po_status;
begin
  select case
           when bool_and(qty_received + qty_closed = qty_ordered) then 'closed'
           when sum(qty_received) > 0 then 'partially_received'
           else 'new'
         end::public.brand_po_status
    into v_status
    from public.brand_po_lines where brand_po_id = p_brand_po_id;
  update public.brand_pos set status = v_status where id = p_brand_po_id and status is distinct from v_status;
end $$;

-- ---------------------------------------------------------------------------
-- Receiving and back orders
-- ---------------------------------------------------------------------------
create or replace function public.ov_on_receiving_line() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.brand_po_lines; v_po uuid;
begin
  select brand_po_id into v_po from public.receivings where id = new.receiving_id;
  select * into v from public.brand_po_lines where id = new.brand_po_line_id for update;
  if v.brand_po_id <> v_po then raise exception 'That line is on a different brand PO'; end if;
  if new.quantity > v.qty_ordered - v.qty_received - v.qty_closed then
    raise exception 'Cannot receive % of %: only % still open', new.quantity, v.id,
      v.qty_ordered - v.qty_received - v.qty_closed;
  end if;
  update public.brand_po_lines set qty_received = qty_received + new.quantity where id = v.id;
  perform public.ov_refresh_brand_po_status(v.brand_po_id);
  return new;
end $$;

create trigger on_receiving_line after insert on public.receiving_lines
  for each row execute function public.ov_on_receiving_line();

create or replace function public.ov_on_back_order_closure() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.brand_po_lines;
begin
  select * into v from public.brand_po_lines where id = new.brand_po_line_id for update;
  if new.quantity > v.qty_ordered - v.qty_received - v.qty_closed then
    raise exception 'Only % still open on that line', v.qty_ordered - v.qty_received - v.qty_closed;
  end if;
  update public.brand_po_lines set qty_closed = qty_closed + new.quantity where id = v.id;
  perform public.ov_refresh_brand_po_status(v.brand_po_id);
  return new;
end $$;

create trigger on_back_order_closure after insert on public.back_order_closures
  for each row execute function public.ov_on_back_order_closure();

-- Receiving lines and closures are history: never edited or deleted.
create or replace function public.ov_block_change() returns trigger
language plpgsql as $$
begin
  raise exception '% records cannot be changed or deleted; record a correction instead', tg_table_name;
end $$;

create trigger block_change before update or delete on public.receiving_lines
  for each row execute function public.ov_block_change();
create trigger block_change before update or delete on public.back_order_closures
  for each row execute function public.ov_block_change();

-- p_lines: [{"brand_po_line_id": uuid, "quantity": int}, ...]; zero quantities are skipped.
create or replace function public.ov_receive(
  p_brand_po_id uuid, p_received_on date, p_brand_invoice_number text,
  p_brand_invoice_shipping numeric, p_brand_invoice_tax numeric, p_notes text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_count integer := 0; v_line jsonb;
begin
  perform public.ov_require_internal();
  if coalesce(btrim(p_brand_invoice_number), '') = '' then
    raise exception 'The brand invoice number is required';
  end if;
  if not exists (select 1 from public.brand_pos where id = p_brand_po_id) then
    raise exception 'Brand PO not found';
  end if;
  insert into public.receivings (brand_po_id, received_on, brand_invoice_number,
                                 brand_invoice_shipping, brand_invoice_tax, notes)
  values (p_brand_po_id, p_received_on, btrim(p_brand_invoice_number),
          coalesce(p_brand_invoice_shipping, 0), coalesce(p_brand_invoice_tax, 0), p_notes)
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    if coalesce((v_line->>'quantity')::integer, 0) > 0 then
      insert into public.receiving_lines (receiving_id, brand_po_line_id, quantity)
      values (v_id, (v_line->>'brand_po_line_id')::uuid, (v_line->>'quantity')::integer);
      v_count := v_count + 1;
    end if;
  end loop;
  if v_count = 0 then raise exception 'Enter a quantity for at least one line'; end if;
  return v_id;
end $$;

create or replace function public.ov_close_back_order(
  p_brand_po_line_id uuid, p_quantity integer, p_reason public.closure_reason, p_note text, p_closed_on date)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.ov_require_internal();
  if coalesce(btrim(p_note), '') = '' then raise exception 'A note is required'; end if;
  insert into public.back_order_closures (brand_po_line_id, quantity, reason, note, closed_on)
  values (p_brand_po_line_id, p_quantity, p_reason, btrim(p_note), coalesce(p_closed_on, current_date))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.ov_ship_receiving(
  p_receiving_id uuid, p_shipped_on date, p_carrier text, p_tracking_number text, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.ov_require_internal();
  insert into public.shipments (receiving_id, shipped_on, carrier, tracking_number, notes)
  values (p_receiving_id, p_shipped_on, nullif(btrim(p_carrier), ''), nullif(btrim(p_tracking_number), ''), p_notes)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Invoices: one per shipped receiving, for just what was picked up.
-- ---------------------------------------------------------------------------
create or replace function public.ov_create_invoice(
  p_receiving_id uuid, p_invoice_date date, p_shipping_amount numeric, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_rec public.receivings;
  v_bpo public.brand_pos;
  v_cpo public.customer_pos;
  v_cust public.customers;
  v_rate numeric;
  v_inv_id uuid;
  v_no integer := 0;
  r record;
  v_unit numeric; v_sub numeric; v_tax numeric; v_cost numeric; v_profit numeric;
  v_payout numeric; v_oasys numeric; v_owner numeric;
  v_line_id uuid;
begin
  perform public.ov_require_internal();
  select * into v_rec from public.receivings where id = p_receiving_id;
  if not found then raise exception 'Receiving not found'; end if;
  if not exists (select 1 from public.shipments where receiving_id = p_receiving_id) then
    raise exception 'Mark this pickup shipped before invoicing it';
  end if;
  if exists (select 1 from public.customer_invoices where receiving_id = p_receiving_id) then
    raise exception 'This pickup is already invoiced';
  end if;
  select * into v_bpo from public.brand_pos where id = v_rec.brand_po_id;
  select * into v_cpo from public.customer_pos where id = v_bpo.customer_po_id;
  select * into v_cust from public.customers where id = v_cpo.customer_id;

  if v_cust.resale_exempt then
    v_rate := 0;
  else
    select rate_pct into v_rate from public.sales_tax_rates
     where state = v_cpo.ship_to_state and public.ov_in_force(starts_on, ends_on, p_invoice_date);
    if not found then
      raise exception 'No sales tax rate for % in force on %', v_cpo.ship_to_state, p_invoice_date;
    end if;
  end if;

  insert into public.customer_invoices (invoice_number, customer_id, customer_po_id, receiving_id,
    invoice_date, due_date, ship_to_address, ship_to_state, tax_rate_pct, resale_exempt,
    subtotal, shipping_amount, tax_amount, total, notes)
  values (public.ov_next_number('invoice'), v_cust.id, v_cpo.id, p_receiving_id,
    p_invoice_date, p_invoice_date + v_cust.payment_terms_days, v_cpo.ship_to_address, v_cpo.ship_to_state,
    v_rate, v_cust.resale_exempt, 0, coalesce(p_shipping_amount, 0), 0, 0, p_notes)
  returning id into v_inv_id;

  for r in
    select rl.id as receiving_line_id, rl.quantity, bpl.list_cost, bpl.net_unit_cost, bpl.brand_po_id,
           cpl.*, f.brand_id, f.upc,
           concat_ws(' ', b.name, f.model, f.color, f.size) as description
      from public.receiving_lines rl
      join public.brand_po_lines bpl on bpl.id = rl.brand_po_line_id
      join public.customer_po_lines cpl on cpl.id = bpl.customer_po_line_id
      join public.frames f on f.id = cpl.frame_id
      join public.brands b on b.id = f.brand_id
     where rl.receiving_id = p_receiving_id
     order by rl.created_at, rl.id
  loop
    v_no := v_no + 1;
    v_unit := public.ov_customer_unit_price(r.list_cost, v_cpo.markup_pct);
    v_sub := v_unit * r.quantity;
    v_tax := round(v_sub * v_rate / 100, 2);
    insert into public.customer_invoice_lines (invoice_id, line_no, receiving_line_id, customer_po_line_id,
      frame_id, description, upc, quantity, unit_price, line_subtotal, tax_rate_pct, tax_amount, line_total)
    values (v_inv_id, v_no, r.receiving_line_id, r.id, r.frame_id, r.description, r.upc, r.quantity,
      v_unit, v_sub, v_rate, v_tax, v_sub + v_tax)
    returning id into v_line_id;

    -- Profit = invoice before shipping and tax - the store's cost.
    v_cost := round(r.net_unit_cost * r.quantity, 2);
    v_profit := v_sub - v_cost;
    v_payout := public.ov_store_payout(r.payout_method, r.payout_rate_pct, r.payout_flat_amount,
                                       r.quantity, r.list_cost, v_profit);
    v_oasys := v_profit - v_payout;
    v_owner := public.ov_owner_share(v_oasys, r.owner_pct);
    insert into public.profit_lines (invoice_line_id, entry_date, invoice_id, customer_id, customer_po_id,
      brand_po_id, store_id, brand_id, frame_id, quantity, revenue, store_unit_cost, store_cost, profit,
      payout_method, payout_rate_pct, payout_flat_amount, list_cost, store_payout, oasys_share,
      owner_pct, partner_pct, owner_share, partner_share, owed_to_store, loss_flag)
    values (v_line_id, p_invoice_date, v_inv_id, v_cust.id, v_cpo.id, r.brand_po_id, r.store_id, r.brand_id,
      r.frame_id, r.quantity, v_sub, r.net_unit_cost, v_cost, v_profit,
      r.payout_method, r.payout_rate_pct, r.payout_flat_amount, r.list_cost, v_payout, v_oasys,
      r.owner_pct, r.partner_pct, v_owner, v_oasys - v_owner, v_cost + v_payout, v_payout > v_profit);
  end loop;

  if v_no = 0 then raise exception 'This pickup has no lines to invoice'; end if;

  update public.customer_invoices i set
    subtotal = s.sub, tax_amount = s.tax, total = s.sub + s.tax + i.shipping_amount
  from (select sum(line_subtotal) sub, sum(tax_amount) tax
          from public.customer_invoice_lines where invoice_id = v_inv_id) s
  where i.id = v_inv_id;
  return v_inv_id;
end $$;

-- ---------------------------------------------------------------------------
-- Credit notes. Issued invoices never change; a credit note reverses part or all of one.
-- p_lines: [{"invoice_line_id": uuid, "quantity": int, "amount": "10.00"}, ...]
--   Return, defect or unsold (frames go back to the store): give quantity; the price of those frames is
--   credited and the store's cost and payout for them are reversed.
--   Price correction / other: give amount (before tax); nothing goes back to the store.
-- ---------------------------------------------------------------------------
create or replace function public.ov_create_credit_note(
  p_invoice_id uuid, p_credit_date date, p_reason public.credit_reason, p_note text,
  p_shipping_amount numeric, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_inv public.customer_invoices;
  v_id uuid;
  v_line jsonb;
  il public.customer_invoice_lines;
  pl public.profit_lines;
  v_returns boolean := p_reason in ('return', 'defect', 'unsold');
  v_qty integer; v_amount numeric; v_tax numeric;
  v_credited_qty integer; v_credited_amt numeric;
  v_cost numeric; v_payout numeric; v_profit numeric; v_oasys numeric; v_owner numeric;
  v_cnl_id uuid;
  v_count integer := 0;
begin
  perform public.ov_require_internal();
  if coalesce(btrim(p_note), '') = '' then raise exception 'A note is required'; end if;
  select * into v_inv from public.customer_invoices where id = p_invoice_id;
  if not found then raise exception 'Invoice not found'; end if;
  if coalesce(p_shipping_amount, 0) > v_inv.shipping_amount
       - coalesce((select sum(shipping_amount) from public.credit_notes where invoice_id = p_invoice_id), 0) then
    raise exception 'Cannot credit more shipping than was invoiced';
  end if;

  insert into public.credit_notes (credit_number, invoice_id, customer_id, credit_date, reason, note,
                                   subtotal, shipping_amount, tax_amount, total)
  values (public.ov_next_number('credit_note'), p_invoice_id, v_inv.customer_id, p_credit_date, p_reason,
          btrim(p_note), 0, coalesce(p_shipping_amount, 0), 0, 0)
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    select * into il from public.customer_invoice_lines where id = (v_line->>'invoice_line_id')::uuid;
    if not found or il.invoice_id <> p_invoice_id then raise exception 'A line is not on this invoice'; end if;
    select * into pl from public.profit_lines where invoice_line_id = il.id;
    select coalesce(sum(quantity), 0), coalesce(sum(amount), 0) into v_credited_qty, v_credited_amt
      from public.credit_note_lines where invoice_line_id = il.id;

    if v_returns then
      v_qty := coalesce((v_line->>'quantity')::integer, 0);
      if v_qty = 0 then continue; end if;
      if v_qty < 0 or v_qty > il.quantity - v_credited_qty then
        raise exception 'Only % frames of "%" can still be returned', il.quantity - v_credited_qty, il.description;
      end if;
      v_amount := il.unit_price * v_qty;
      v_cost := round(pl.store_unit_cost * v_qty, 2);
      -- Reverse the store's payout for these frames.
      v_payout := case when v_qty = il.quantity - v_credited_qty
                    then pl.store_payout + coalesce((select sum(p2.store_payout) from public.profit_lines p2
                           join public.credit_note_lines c2 on c2.id = p2.credit_note_line_id
                          where c2.invoice_line_id = il.id and c2.returns_to_store), 0)
                    else round(pl.store_payout * v_qty / il.quantity, 2) end;
    else
      v_qty := 0;
      v_amount := nullif(v_line->>'amount', '')::numeric;
      if v_amount is null or v_amount = 0 then continue; end if;
      v_cost := 0;
      -- Price correction: the store's cost stays; payout follows the saved method.
      v_payout := case pl.payout_method
                    when 'profit_pct' then least(round(v_amount * pl.payout_rate_pct / 100, 2), pl.store_payout)
                    else 0 end;
    end if;
    if v_amount <= 0 or v_amount > il.line_subtotal - v_credited_amt then
      raise exception 'Cannot credit more than % on "%"', il.line_subtotal - v_credited_amt, il.description;
    end if;
    v_tax := round(v_amount * il.tax_rate_pct / 100, 2);

    insert into public.credit_note_lines (credit_note_id, invoice_line_id, quantity, returns_to_store, amount, tax_amount)
    values (v_id, il.id, v_qty, v_returns, v_amount, v_tax)
    returning id into v_cnl_id;

    v_profit := -v_amount + v_cost;     -- revenue reversed, store cost reversed
    v_oasys := v_profit + v_payout;     -- payout reversed
    v_owner := public.ov_owner_share(v_oasys, pl.owner_pct);
    insert into public.profit_lines (credit_note_line_id, entry_date, invoice_id, customer_id, customer_po_id,
      brand_po_id, store_id, brand_id, frame_id, quantity, revenue, store_unit_cost, store_cost, profit,
      payout_method, payout_rate_pct, payout_flat_amount, list_cost, store_payout, oasys_share,
      owner_pct, partner_pct, owner_share, partner_share, owed_to_store, loss_flag)
    values (v_cnl_id, p_credit_date, pl.invoice_id, pl.customer_id, pl.customer_po_id, pl.brand_po_id,
      pl.store_id, pl.brand_id, pl.frame_id, -v_qty, -v_amount, pl.store_unit_cost, -v_cost, v_profit,
      pl.payout_method, pl.payout_rate_pct, pl.payout_flat_amount, pl.list_cost, -v_payout, v_oasys,
      pl.owner_pct, pl.partner_pct, v_owner, v_oasys - v_owner, -v_cost - v_payout, false);
    v_count := v_count + 1;
  end loop;

  if v_count = 0 and coalesce(p_shipping_amount, 0) = 0 then
    raise exception 'Enter at least one quantity or amount to credit';
  end if;

  update public.credit_notes c set subtotal = s.sub, tax_amount = s.tax, total = s.sub + s.tax + c.shipping_amount
  from (select coalesce(sum(amount), 0) sub, coalesce(sum(tax_amount), 0) tax
          from public.credit_note_lines where credit_note_id = v_id) s
  where c.id = v_id;
  perform public.ov_refresh_invoice_status(p_invoice_id);
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Invoice balances and payments
-- ---------------------------------------------------------------------------
create or replace function public.ov_invoice_balance(p_invoice_id uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select i.total
       - coalesce((select sum(amount) from public.customer_payment_allocations where invoice_id = i.id), 0)
       - coalesce((select sum(total) from public.credit_notes where invoice_id = i.id), 0)
  from public.customer_invoices i where i.id = p_invoice_id
$$;

create or replace function public.ov_refresh_invoice_status(p_invoice_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_bal numeric; v_paid numeric; v_status public.invoice_status;
begin
  v_bal := public.ov_invoice_balance(p_invoice_id);
  select coalesce(sum(amount), 0) into v_paid from public.customer_payment_allocations where invoice_id = p_invoice_id;
  v_status := case when v_bal <= 0 then 'paid' when v_paid > 0 then 'partially_paid' else 'issued' end;
  update public.customer_invoices set status = v_status where id = p_invoice_id and status is distinct from v_status;
end $$;

-- p_allocations: [{"invoice_id": uuid, "amount": "126.00"}, ...] adding up to p_amount.
-- A card surcharge is recorded on the payment and never touches profit or payouts.
create or replace function public.ov_record_customer_payment(
  p_customer_id uuid, p_received_on date, p_method public.payment_method, p_amount numeric,
  p_card_surcharge numeric, p_reference text, p_notes text, p_allocations jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; a jsonb; v_inv public.customer_invoices; v_amt numeric; v_sum numeric := 0;
begin
  perform public.ov_require_internal();
  insert into public.customer_payments (customer_id, received_on, method, amount, card_surcharge, reference, notes)
  values (p_customer_id, p_received_on, p_method, p_amount, coalesce(p_card_surcharge, 0), p_reference, p_notes)
  returning id into v_id;
  for a in select * from jsonb_array_elements(coalesce(p_allocations, '[]')) loop
    v_amt := nullif(a->>'amount', '')::numeric;
    if v_amt is null or v_amt = 0 then continue; end if;
    select * into v_inv from public.customer_invoices where id = (a->>'invoice_id')::uuid;
    if not found or v_inv.customer_id <> p_customer_id then raise exception 'Invoice is not this customer''s'; end if;
    if v_amt > public.ov_invoice_balance(v_inv.id) then
      raise exception 'Payment of % is more than the % still due on %', v_amt, public.ov_invoice_balance(v_inv.id), v_inv.invoice_number;
    end if;
    insert into public.customer_payment_allocations (payment_id, invoice_id, amount) values (v_id, v_inv.id, v_amt);
    perform public.ov_refresh_invoice_status(v_inv.id);
    v_sum := v_sum + v_amt;
  end loop;
  if v_sum <> p_amount then
    raise exception 'The payment (%) must be fully applied to invoices (applied %)', p_amount, v_sum;
  end if;
  return v_id;
end $$;

-- Pays a store for the chosen profit lines: their store cost plus payout (credits net off).
create or replace function public.ov_record_store_payout(
  p_store_id uuid, p_paid_on date, p_method public.payment_method, p_reference text, p_notes text,
  p_profit_line_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_total numeric;
begin
  perform public.ov_require_internal();
  if p_profit_line_ids is null or cardinality(p_profit_line_ids) = 0 then
    raise exception 'Choose at least one line to pay';
  end if;
  if exists (select 1 from public.profit_lines where id = any(p_profit_line_ids) and store_id <> p_store_id) then
    raise exception 'A line belongs to a different store';
  end if;
  if exists (select 1 from public.store_payout_allocations where profit_line_id = any(p_profit_line_ids)) then
    raise exception 'A line has already been paid';
  end if;
  select sum(owed_to_store) into v_total from public.profit_lines where id = any(p_profit_line_ids);
  insert into public.store_payouts (store_id, paid_on, method, amount, reference, notes)
  values (p_store_id, p_paid_on, p_method, v_total, p_reference, p_notes)
  returning id into v_id;
  insert into public.store_payout_allocations (store_payout_id, profit_line_id, amount)
  select v_id, id, owed_to_store from public.profit_lines where id = any(p_profit_line_ids);
  return v_id;
end $$;

-- Issued invoices, credit notes, profit lines and payments are history: never edited or deleted
-- (the invoice status column is the only thing that moves).
create or replace function public.ov_lock_invoice() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Issued invoices cannot be deleted; issue a credit note'; end if;
  -- Totals are filled in by ov_create_invoice in the same transaction that creates the invoice.
  if (to_jsonb(new) - 'status' - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     <> (to_jsonb(old) - 'status' - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     or (old.created_at <> now()
         and (new.subtotal, new.tax_amount, new.total) is distinct from (old.subtotal, old.tax_amount, old.total)) then
    raise exception 'Issued invoices cannot be changed; issue a credit note';
  end if;
  return new;
end $$;

create trigger lock_invoice before update or delete on public.customer_invoices
  for each row execute function public.ov_lock_invoice();

create or replace function public.ov_lock_credit_note() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Credit notes cannot be deleted'; end if;
  if (to_jsonb(new) - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     <> (to_jsonb(old) - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     or (old.created_at <> now()
         and (new.subtotal, new.tax_amount, new.total) is distinct from (old.subtotal, old.tax_amount, old.total)) then
    raise exception 'Credit notes cannot be changed';
  end if;
  return new;
end $$;

create trigger lock_credit_note before update or delete on public.credit_notes
  for each row execute function public.ov_lock_credit_note();

create trigger block_change before update or delete on public.customer_invoice_lines
  for each row execute function public.ov_block_change();
create trigger block_change before update or delete on public.credit_note_lines
  for each row execute function public.ov_block_change();
create trigger block_change before update or delete on public.profit_lines
  for each row execute function public.ov_block_change();
create trigger block_change before update or delete on public.customer_payment_allocations
  for each row execute function public.ov_block_change();
create trigger block_change before update or delete on public.store_payout_allocations
  for each row execute function public.ov_block_change();

-- ---------------------------------------------------------------------------
-- Rebates (stage 1 keeps the tables and the split; screens come in stage 2).
-- The split copies the store's rebate share and the owner/partner split in force at the end of the
-- rebate period. (Which date fixes these is to be confirmed with the owner in stage 2.)
-- ---------------------------------------------------------------------------
create or replace function public.ov_split_rebate(p_rebate_entry_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare e public.rebate_entries; v_share numeric; s public.partner_split_terms;
        v_store numeric; v_oasys numeric; v_owner numeric; v_id uuid;
begin
  perform public.ov_require_internal();
  select * into e from public.rebate_entries where id = p_rebate_entry_id;
  select share_pct into v_share from public.store_rebate_share_terms
   where store_id = e.store_id and public.ov_in_force(starts_on, ends_on, e.period_end);
  if v_share is null then raise exception 'The store has no rebate share in force on %', e.period_end; end if;
  select * into s from public.partner_split_terms where public.ov_in_force(starts_on, ends_on, e.period_end);
  if not found then raise exception 'No owner/partner split in force on %', e.period_end; end if;
  v_store := round(e.amount * v_share / 100, 2);
  v_oasys := e.amount - v_store;
  v_owner := public.ov_owner_share(v_oasys, s.owner_pct);
  insert into public.rebate_splits (rebate_entry_id, store_share_pct, store_amount, oasys_amount,
                                    owner_pct, partner_pct, owner_amount, partner_amount)
  values (e.id, v_share, v_store, v_oasys, s.owner_pct, s.partner_pct, v_owner, v_oasys - v_owner)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Profit summary with filters. Money returned as text so the app never sees floating point.
-- Rebates count only once received; expected and earned rebates are shown separately.
-- ---------------------------------------------------------------------------
create or replace function public.ov_profit_summary(
  p_from date default null, p_to date default null, p_customer_id uuid default null,
  p_brand_id uuid default null, p_store_id uuid default null, p_customer_po_id uuid default null)
returns table (
  frames bigint, revenue text, store_cost text, profit text, store_payout text, oasys_share text,
  owner_share text, partner_share text, rebates_received_oasys text, rebates_owner text, rebates_partner text,
  rebates_pending text, owner_total text, partner_total text, loss_lines bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  v record; rb record; rp numeric;
  v_rebates_apply boolean := p_customer_id is null and p_customer_po_id is null;
begin
  if not public.ov_is_internal() and session_user = 'authenticator' then
    raise exception 'Only the owner, partner or staff can see profit' using errcode = '42501';
  end if;
  select coalesce(sum(quantity), 0) q, coalesce(sum(pl.revenue), 0) rev, coalesce(sum(pl.store_cost), 0) cost,
         coalesce(sum(pl.profit), 0) prof, coalesce(sum(pl.store_payout), 0) pay,
         coalesce(sum(pl.oasys_share), 0) oas, coalesce(sum(pl.owner_share), 0) own,
         coalesce(sum(pl.partner_share), 0) par, count(*) filter (where pl.loss_flag) losses
    into v
    from public.profit_lines pl
   where (p_from is null or pl.entry_date >= p_from) and (p_to is null or pl.entry_date <= p_to)
     and (p_customer_id is null or pl.customer_id = p_customer_id)
     and (p_brand_id is null or pl.brand_id = p_brand_id)
     and (p_store_id is null or pl.store_id = p_store_id)
     and (p_customer_po_id is null or pl.customer_po_id = p_customer_po_id);

  select coalesce(sum(s.oasys_amount), 0) oas, coalesce(sum(s.owner_amount), 0) own,
         coalesce(sum(s.partner_amount), 0) par
    into rb
    from public.rebate_entries e join public.rebate_splits s on s.rebate_entry_id = e.id
   where v_rebates_apply and e.status = 'received'
     and (p_from is null or e.received_on >= p_from) and (p_to is null or e.received_on <= p_to)
     and (p_brand_id is null or e.brand_id = p_brand_id) and (p_store_id is null or e.store_id = p_store_id);

  select coalesce(sum(e.amount), 0) into rp
    from public.rebate_entries e
   where v_rebates_apply and e.status in ('expected', 'earned')
     and (p_brand_id is null or e.brand_id = p_brand_id) and (p_store_id is null or e.store_id = p_store_id);

  return query select v.q::bigint, v.rev::text, v.cost::text, v.prof::text, v.pay::text, v.oas::text,
    v.own::text, v.par::text, rb.oas::text, rb.own::text, rb.par::text, rp::text,
    (v.own + rb.own)::text, (v.par + rb.par)::text, v.losses::bigint;
end $$;

-- Find a whole order by either number (customer PO, our brand PO or the store's PO number).
create or replace function public.ov_find_orders(p_query text)
returns setof uuid language sql stable security invoker set search_path = public as $$
  select distinct cp.id from public.customer_pos cp
  left join public.brand_pos bp on bp.customer_po_id = cp.id
  where cp.po_number ilike '%' || p_query || '%'
     or bp.our_po_number ilike '%' || p_query || '%'
     or bp.store_po_number ilike '%' || p_query || '%'
$$;
