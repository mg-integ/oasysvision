-- Invoice changes (owner, 28 Dec 2026).
--   No sales tax on any invoice: every customer is a reseller.
--   An issued invoice can be edited: dates, shipping, notes and the price of its frames. Profit, the store's
--   payout and the split follow the new price. This replaces the older rule that only a credit note could correct it.
--   A list of what is ready to invoice, with what it will come to.

-- ---------------------------------------------------------------------------
-- New invoices: as before, without the sales tax lookup.
-- ---------------------------------------------------------------------------
create or replace function public.ov_create_invoice(
  p_receiving_id uuid, p_invoice_date date, p_shipping_amount numeric, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_rec public.receivings;
  v_bpo public.brand_pos;
  v_cpo public.customer_pos;
  v_cust public.customers;
  v_rate constant numeric := 0;  -- no sales tax: every customer is a reseller
  v_inv_id uuid;
  v_no integer := 0;
  r record;
  v_unit numeric; v_sub numeric; v_tax numeric; v_cost numeric; v_profit numeric;
  v_payout numeric; v_oasys numeric; v_owner numeric; v_net numeric;
  v_line_id uuid;
begin
  perform public.ov_require_internal();
  select * into v_rec from public.receivings where id = p_receiving_id;
  if not found then raise exception 'Receiving not found'; end if;
  if not exists (select 1 from public.shipments where receiving_id = p_receiving_id) then
    raise exception 'Mark this pickup shipped before invoicing it';
  end if;
  if exists (select 1 from public.customer_invoices where receiving_id = p_receiving_id) then
    raise exception 'This shipment is already invoiced';
  end if;
  select * into v_bpo from public.brand_pos where id = v_rec.brand_po_id;
  select * into v_cpo from public.customer_pos where id = v_bpo.customer_po_id;
  select * into v_cust from public.customers where id = v_cpo.customer_id;

  insert into public.customer_invoices (invoice_number, customer_id, customer_po_id, receiving_id,
    invoice_date, due_date, ship_to_address, ship_to_state, tax_rate_pct, resale_exempt,
    subtotal, shipping_amount, tax_amount, total, notes)
  values (public.ov_next_number('invoice'), v_cust.id, v_cpo.id, p_receiving_id,
    p_invoice_date, p_invoice_date + v_cust.payment_terms_days, v_cpo.ship_to_address, v_cpo.ship_to_state,
    v_rate, v_cust.resale_exempt, 0, coalesce(p_shipping_amount, 0), 0, 0, p_notes)
  returning id into v_inv_id;

  for r in
    select rl.id as receiving_line_id, rl.quantity,
           coalesce(rl.list_cost, bpl.list_cost) as list_cost,
           rl.list_cost is not null as from_brand_invoice, rl.net_amount, rl.net_unit_cost as invoice_net_unit,
           bpl.net_unit_cost as typed_net_unit_cost, bpl.brand_po_id,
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
    if r.from_brand_invoice then
      -- The PO's current pricing (editable until now). Our cost is what the brand charged, when known.
      v_unit := public.ov_customer_price(r.list_cost, v_bpo.customer_discount_pct, v_bpo.profit_type, v_bpo.profit_value);
      v_net := case when r.net_amount is not null then r.invoice_net_unit
                    else public.ov_our_cost(r.list_cost, v_bpo.brand_discount_pct) end;
    else
      v_unit := public.ov_customer_unit_price(r.list_cost, v_cpo.markup_pct);
      v_net := r.typed_net_unit_cost;
    end if;
    v_sub := v_unit * r.quantity;
    v_tax := round(v_sub * v_rate / 100, 2);
    insert into public.customer_invoice_lines (invoice_id, line_no, receiving_line_id, customer_po_line_id,
      frame_id, description, upc, quantity, unit_price, line_subtotal, tax_rate_pct, tax_amount, line_total)
    values (v_inv_id, v_no, r.receiving_line_id, r.id, r.frame_id, r.description, r.upc, r.quantity,
      v_unit, v_sub, v_rate, v_tax, v_sub + v_tax)
    returning id into v_line_id;

    -- Profit = invoice before shipping and tax - our cost; the store's share comes from its saved terms.
    v_cost := coalesce(r.net_amount, round(v_net * r.quantity, 2));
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
      r.frame_id, r.quantity, v_sub, v_net, v_cost, v_profit,
      r.payout_method, r.payout_rate_pct, r.payout_flat_amount, r.list_cost, v_payout, v_oasys,
      r.owner_pct, r.partner_pct, v_owner, v_oasys - v_owner, v_cost + v_payout, v_payout > v_profit);
  end loop;

  if v_no = 0 then raise exception 'This shipment has no lines to invoice'; end if;

  update public.customer_invoices i set
    subtotal = s.sub, tax_amount = s.tax, total = s.sub + s.tax + i.shipping_amount
  from (select sum(line_subtotal) sub, sum(tax_amount) tax
          from public.customer_invoice_lines where invoice_id = v_inv_id) s
  where i.id = v_inv_id;
  return v_inv_id;
end $$;

-- ---------------------------------------------------------------------------
-- Editing. The history triggers let these changes through only while ov_update_invoice() (or the tax clean-up
-- below) is running; there are still no update policies on these tables. Every change stays in audit_log.
-- ---------------------------------------------------------------------------
create or replace function public.ov_editing_invoice() returns boolean
language sql stable as $$
  select coalesce(current_setting('ov.editing_invoice', true), '') = 'on'
$$;

create or replace function public.ov_block_change() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and public.ov_deleting() then return old; end if;
  if tg_op = 'UPDATE' and public.ov_editing_invoice() and tg_table_name in ('customer_invoice_lines', 'profit_lines') then
    return new;
  end if;
  raise exception '% records cannot be changed or deleted; record a correction instead', tg_table_name;
end $$;

create or replace function public.ov_lock_invoice() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if public.ov_deleting() then return old; end if;
    raise exception 'Issued invoices cannot be deleted directly';
  end if;
  if public.ov_editing_invoice() then return new; end if;
  -- Totals are filled in by ov_create_invoice in the same transaction that creates the invoice.
  if (to_jsonb(new) - 'status' - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     <> (to_jsonb(old) - 'status' - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     or (old.created_at <> now()
         and (new.subtotal, new.tax_amount, new.total) is distinct from (old.subtotal, old.tax_amount, old.total)) then
    raise exception 'Issued invoices cannot be changed directly';
  end if;
  return new;
end $$;

-- p_lines: [{"invoice_line_id": uuid, "unit_price": "89.25"}, ...]; lines left out keep their price.
create or replace function public.ov_update_invoice(
  p_invoice_id uuid, p_invoice_date date, p_due_date date, p_shipping_amount numeric, p_notes text, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_inv public.customer_invoices;
  il public.customer_invoice_lines;
  pl public.profit_lines;
  r record;
  v_sub numeric; v_tax numeric; v_profit numeric; v_payout numeric; v_oasys numeric; v_owner numeric;
  v_settled numeric;
begin
  perform public.ov_require_internal();
  -- Held until the end, so no payment or credit note can land on it halfway.
  select * into v_inv from public.customer_invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found'; end if;
  if p_invoice_date is null or p_due_date is null then raise exception 'Enter the invoice date and the due date'; end if;
  if p_due_date < p_invoice_date then raise exception 'The due date is before the invoice date'; end if;
  if p_shipping_amount is null or p_shipping_amount < 0 then raise exception 'Enter the shipping amount, or 0'; end if;
  if p_shipping_amount < (select coalesce(sum(shipping_amount), 0) from public.credit_notes where invoice_id = p_invoice_id) then
    raise exception 'More shipping than that is already credited on this invoice';
  end if;

  perform set_config('ov.editing_invoice', 'on', true);

  for r in select (e->>'invoice_line_id')::uuid as id, nullif(e->>'unit_price', '')::numeric as price
             from jsonb_array_elements(coalesce(p_lines, '[]')) e loop
    select * into il from public.customer_invoice_lines where id = r.id and invoice_id = p_invoice_id;
    if not found then raise exception 'A line is not on this invoice'; end if;
    if r.price is null or r.price < 0 or r.price <> round(r.price, 2) then
      raise exception 'Enter a price in dollars and cents for %', il.description;
    end if;
    if r.price = il.unit_price then continue; end if;
    if exists (select 1 from public.credit_note_lines where invoice_line_id = il.id) then
      raise exception '% has a credit note, so its price can''t change. Delete the credit note first.', il.description;
    end if;
    select * into pl from public.profit_lines where invoice_line_id = il.id for update;

    v_sub := r.price * il.quantity;
    v_tax := round(v_sub * il.tax_rate_pct / 100, 2);
    v_profit := v_sub - pl.store_cost;
    v_payout := public.ov_store_payout(pl.payout_method, pl.payout_rate_pct, pl.payout_flat_amount,
                                       il.quantity, pl.list_cost, v_profit);
    if v_payout <> pl.store_payout
       and exists (select 1 from public.store_payout_allocations where profit_line_id = pl.id) then
      raise exception 'The store is already paid for %, so its price can''t change. Delete the store payout first.', il.description;
    end if;
    v_oasys := v_profit - v_payout;
    v_owner := public.ov_owner_share(v_oasys, pl.owner_pct);

    update public.customer_invoice_lines
       set unit_price = r.price, line_subtotal = v_sub, tax_amount = v_tax, line_total = v_sub + v_tax
     where id = il.id;
    update public.profit_lines
       set revenue = v_sub, profit = v_profit, store_payout = v_payout, oasys_share = v_oasys,
           owner_share = v_owner, partner_share = v_oasys - v_owner,
           owed_to_store = pl.store_cost + v_payout, loss_flag = v_payout > v_profit
     where id = pl.id;
  end loop;

  -- Profit counts on the invoice date; credits keep their own.
  update public.profit_lines set entry_date = p_invoice_date
   where invoice_id = p_invoice_id and invoice_line_id is not null and entry_date <> p_invoice_date;

  select sum(line_subtotal), sum(tax_amount) into v_sub, v_tax
    from public.customer_invoice_lines where invoice_id = p_invoice_id;
  v_settled := v_inv.total - public.ov_invoice_balance(p_invoice_id);
  if v_sub + v_tax + p_shipping_amount < v_settled then
    raise exception 'The new total (%) is less than the % already paid or credited on this invoice',
      v_sub + v_tax + p_shipping_amount, v_settled;
  end if;
  update public.customer_invoices
     set invoice_date = p_invoice_date, due_date = p_due_date, shipping_amount = p_shipping_amount,
         notes = nullif(btrim(p_notes), ''), subtotal = v_sub, tax_amount = v_tax,
         total = v_sub + v_tax + p_shipping_amount
   where id = p_invoice_id;
  perform public.ov_refresh_invoice_status(p_invoice_id);

  perform set_config('ov.editing_invoice', '', true);
end $$;

-- ---------------------------------------------------------------------------
-- Sales tax comes off invoices still waiting to be paid. Ones with money or credits on them are left alone.
-- ---------------------------------------------------------------------------
do $$
declare v_ids uuid[];
begin
  v_ids := array(select id from public.customer_invoices i where i.tax_amount <> 0 and i.status = 'issued'
                    and not exists (select 1 from public.customer_payment_allocations where invoice_id = i.id)
                    and not exists (select 1 from public.credit_notes where invoice_id = i.id));
  perform set_config('ov.editing_invoice', 'on', true);
  update public.customer_invoice_lines set tax_rate_pct = 0, tax_amount = 0, line_total = line_subtotal
   where invoice_id = any(v_ids);
  update public.customer_invoices set tax_rate_pct = 0, tax_amount = 0, total = subtotal + shipping_amount
   where id = any(v_ids);
  perform set_config('ov.editing_invoice', '', true);
end $$;

-- ---------------------------------------------------------------------------
-- Received but not invoiced, with the invoice amount before shipping. Same pricing as ov_create_invoice.
-- ---------------------------------------------------------------------------
create view public.v_to_invoice with (security_invoker = true) as
select r.id, r.received_on, r.brand_invoice_number, sh.shipped_on,
       bp.id as brand_po_id, bp.our_po_number, b.name as brand,
       cp.id as customer_po_id, cp.po_number as customer_po_number, cp.customer_id, c.company_name as customer,
       coalesce(sum(rl.quantity), 0) as quantity,
       coalesce(sum(rl.quantity * case when rl.list_cost is not null
         then public.ov_customer_price(rl.list_cost, bp.customer_discount_pct, bp.profit_type, bp.profit_value)
         else public.ov_customer_unit_price(bpl.list_cost, cp.markup_pct) end), 0)::text as amount
  from public.receivings r
  join public.brand_pos bp on bp.id = r.brand_po_id
  join public.brands b on b.id = bp.brand_id
  join public.customer_pos cp on cp.id = bp.customer_po_id
  join public.customers c on c.id = cp.customer_id
  left join public.shipments sh on sh.receiving_id = r.id
  left join public.receiving_lines rl on rl.receiving_id = r.id
  left join public.brand_po_lines bpl on bpl.id = rl.brand_po_line_id
 where not exists (select 1 from public.customer_invoices i where i.receiving_id = r.id)
 group by r.id, sh.shipped_on, bp.id, b.name, cp.id, c.company_name;

revoke all on public.v_to_invoice from anon;
grant select on public.v_to_invoice to authenticated;
revoke execute on function public.ov_editing_invoice(),
  public.ov_update_invoice(uuid, date, date, numeric, text, jsonb) from anon, public;
grant execute on function public.ov_editing_invoice(),
  public.ov_update_invoice(uuid, date, date, numeric, text, jsonb) to authenticated;
