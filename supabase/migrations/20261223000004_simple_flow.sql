-- Oasys Vision: the simpler order flow the owner described on 23 Dec 2026.
--   Upload the customer's PO file -> one brand PO per brand, reformatted by the store's column rules for that
--   brand and named with our PO number -> Submitted -> each line marked In stock / Backordered / Discontinued
--   -> brand invoice uploaded and matched, items scanned or checked off -> Shipped -> invoice
--   -> on payment, the profit is split between Oasys Vision and the store.
-- Pricing (owner decisions, 23 Dec 2026), per frame:
--   our cost       = brand invoice price - the discount we get from the brand (set per store and brand)
--   customer price = brand invoice price - the discount we give the customer (set per store and brand)
--                    + our profit, set on the brand: a % of that discounted price (usually 5) or $ per frame
--   e.g. $100, 20% from Maui Jim, 15% to EZ, 5% profit: cost $80, EZ pays $85 + $4.25 = $89.25.
-- All three are copied onto each brand PO, where they can be edited until it is invoiced.
-- The older typed-in flow (ov_create_brand_po etc.) still works and is unchanged.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
alter type public.brand_po_status rename value 'partially_received' to 'partially_shipped';
alter type public.brand_po_status add value if not exists 'submitted' after 'new';
alter type public.brand_po_status add value if not exists 'shipped' after 'partially_shipped';
alter type public.closure_reason add value if not exists 'discontinued';
create type public.line_status as enum ('pending', 'in_stock', 'backordered', 'discontinued');
create type public.profit_type as enum ('pct', 'per_frame');

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------
-- Our profit on a brand's frames.
alter table public.brands
  add column profit_type public.profit_type not null default 'pct',
  add column profit_value numeric(14,4) not null default 5 check (profit_value >= 0),
  -- Which columns of the brand's invoice file hold the UPC, quantity and price (header names).
  add column invoice_columns jsonb not null default '{}';

-- Per store and brand: the two discounts and how the PO file is reformatted for the brand.
alter table public.store_brand_accounts
  add column brand_discount_pct numeric(7,4) not null default 0 check (brand_discount_pct >= 0 and brand_discount_pct < 100),
  add column customer_discount_pct numeric(7,4) not null default 0 check (customer_discount_pct >= 0 and customer_discount_pct < 100),
  -- [{"from": "Customer header", "to": "Header for the brand"}, ...] in output order. Columns not listed are
  -- removed. Empty means send every column as it is.
  add column po_columns jsonb not null default '[]',
  add column po_file_type text not null default 'xlsx' check (po_file_type in ('xlsx', 'csv'));

-- Which columns of the customer's PO file hold the UPC, quantity, brand and description (header names).
alter table public.customers add column import_columns jsonb not null default '{}';

-- Uploaded files (customer POs, brand invoices). Small files only; kept with the order they belong to.
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('customer_po', 'brand_invoice')),
  file_name text not null,
  content_type text,
  size_bytes integer not null check (size_bytes between 1 and 5000000),
  data bytea not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

alter table public.customer_pos
  add column store_id uuid references public.stores (id),
  add column document_id uuid references public.documents (id),
  add column source_headers jsonb;

alter table public.customer_po_lines
  add column source_row jsonb;           -- the customer's row as uploaded: {"header": "value", ...}

alter table public.brand_pos
  add column brand_discount_pct numeric(7,4) check (brand_discount_pct >= 0 and brand_discount_pct < 100),
  add column customer_discount_pct numeric(7,4) not null default 0
    check (customer_discount_pct >= 0 and customer_discount_pct < 100),
  add column profit_type public.profit_type,
  add column profit_value numeric(14,4) check (profit_value >= 0),
  add column file_name text,
  add column submitted_on date;

-- In the new flow the price comes from the brand invoice, so it is unknown when the PO is placed.
alter table public.brand_po_lines
  alter column list_cost drop not null,
  alter column net_unit_cost drop not null,
  add column line_status public.line_status not null default 'pending',
  add column status_note text;

alter table public.receivings add column document_id uuid references public.documents (id);

-- Each received line carries the brand invoice's price per frame and, when the invoice shows it, the net
-- amount the brand charged for those frames (brands round the net on the line, and the discount can differ
-- line by line). Our cost is that net amount; without one, it is the price less the PO's brand discount.
alter table public.receiving_lines
  add column list_cost numeric(14,4) check (list_cost >= 0),
  add column net_unit_cost numeric(14,4) check (net_unit_cost >= 0),
  add column net_amount numeric(14,2) check (net_amount >= 0);

-- Brand product codes seen on invoices for this frame (e.g. "ZX12-34"), so the next invoice matches by itself.
alter table public.frames add column brand_codes text[] not null default '{}';

create trigger set_updated_at before update on public.documents
  for each row execute function public.ov_set_updated_at();
create trigger audit after insert or update or delete on public.documents
  for each row execute function public.ov_audit();
alter table public.documents enable row level security;
alter table public.documents force row level security;
create policy internal_read on public.documents for select to authenticated using (public.ov_is_internal());
create policy internal_insert on public.documents for insert to authenticated with check (public.ov_is_internal());
grant select, insert on public.documents to authenticated;

-- ---------------------------------------------------------------------------
-- Pricing
-- ---------------------------------------------------------------------------
-- Customer price per frame: brand price less the customer discount, plus our profit (a % of that
-- discounted price, or dollars per frame). Rounded half-up to the cent once, at the end.
create or replace function public.ov_customer_price(
  p_list numeric, p_customer_discount_pct numeric, p_profit_type public.profit_type, p_profit_value numeric)
returns numeric language sql immutable as $$
  select round(case p_profit_type
                 when 'per_frame' then p_list * (1 - p_customer_discount_pct / 100) + p_profit_value
                 else p_list * (1 - p_customer_discount_pct / 100) * (1 + p_profit_value / 100)
               end, 2)
$$;

-- Our cost per frame: brand price less the discount we get. Kept to 4 places like other unit costs.
create or replace function public.ov_our_cost(p_list numeric, p_brand_discount_pct numeric)
returns numeric language sql immutable as $$
  select round(p_list * (1 - p_brand_discount_pct / 100), 4)
$$;

-- ---------------------------------------------------------------------------
-- Status
-- ---------------------------------------------------------------------------
-- New until submitted; Submitted until something ships; Partially shipped while anything is still open;
-- Shipped when every line is shipped or discontinued (Closed if nothing at all shipped).
create or replace function public.ov_refresh_brand_po_status(p_brand_po_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_status public.brand_po_status; v_submitted boolean;
begin
  select submitted_on is not null into v_submitted from public.brand_pos where id = p_brand_po_id;
  select case
           when bool_and(qty_received + qty_closed = qty_ordered) and sum(qty_received) > 0 then 'shipped'
           when bool_and(qty_received + qty_closed = qty_ordered) then 'closed'
           when sum(qty_received) > 0 then 'partially_shipped'
           when v_submitted then 'submitted'
           else 'new'
         end::public.brand_po_status
    into v_status
    from public.brand_po_lines where brand_po_id = p_brand_po_id;
  update public.brand_pos set status = v_status where id = p_brand_po_id and status is distinct from v_status;
end $$;

-- ---------------------------------------------------------------------------
-- Import a customer's PO file
-- p_lines: [{"brand_id": uuid, "upc": text|null, "model": text, "color": text, "size": text, "quantity": int,
--            "row": {...}}, ...]
-- Frames are matched by UPC (leading zeros ignored) or added. One brand PO is made per brand, through the
-- chosen store's account with that brand, carrying the store's discounts and the brand's profit.
-- ---------------------------------------------------------------------------
create or replace function public.ov_normalize_upc(p text) returns text
language sql immutable as $$
  select nullif(ltrim(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '0'), '')
$$;

create or replace function public.ov_import_customer_po(
  p_customer_id uuid, p_store_id uuid, p_po_number text, p_po_date date, p_document_id uuid,
  p_headers jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_cust public.customers;
  v_markup public.customer_markup_terms;
  v_cpo uuid;
  v_line jsonb;
  v_frame uuid;
  v_brand uuid;
  v_acct public.store_brand_accounts;
  v_b public.brands;
  v_bpo uuid;
  v_cpl uuid;
  v_qty integer;
begin
  perform public.ov_require_internal();
  select * into v_cust from public.customers where id = p_customer_id;
  if not found then raise exception 'Customer not found'; end if;
  if coalesce(btrim(p_po_number), '') = '' then raise exception 'Customer PO number is required'; end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then raise exception 'The file has no order lines'; end if;
  if v_cust.ship_to_state is null then
    raise exception 'Add the customer''s ship-to state first (it sets the sales tax rate)';
  end if;
  if not exists (select 1 from public.stores where id = p_store_id) then raise exception 'Choose a store'; end if;

  -- Every brand in the file needs the store's account with it.
  for v_brand in select distinct (e->>'brand_id')::uuid from jsonb_array_elements(p_lines) e loop
    if v_brand is null then raise exception 'Every line needs a brand'; end if;
    if not exists (select 1 from public.store_brand_accounts where store_id = p_store_id and brand_id = v_brand and active) then
      raise exception 'The store has no account with %. Add it on the store''s page first.',
        coalesce((select name from public.brands where id = v_brand), 'that brand');
    end if;
  end loop;

  -- The customer's markup terms are no longer used for pricing (the brand's profit is), but the column is kept.
  select * into v_markup from public.customer_markup_terms
   where customer_id = p_customer_id and public.ov_in_force(starts_on, ends_on, p_po_date);

  insert into public.customer_pos (customer_id, po_number, po_date, ship_to_address, ship_to_state,
                                   markup_pct, markup_terms_id, store_id, document_id, source_headers)
  values (p_customer_id, btrim(p_po_number), p_po_date, v_cust.shipping_address, v_cust.ship_to_state,
          coalesce(v_markup.markup_pct, 0), v_markup.id, p_store_id, p_document_id, p_headers)
  returning id into v_cpo;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_qty := (v_line->>'quantity')::integer;
    if v_qty is null or v_qty <= 0 then continue; end if;
    v_brand := (v_line->>'brand_id')::uuid;
    v_frame := null;
    if public.ov_normalize_upc(v_line->>'upc') is not null then
      select id into v_frame from public.frames
       where public.ov_normalize_upc(upc) = public.ov_normalize_upc(v_line->>'upc') limit 1;
    end if;
    if v_frame is null then
      insert into public.frames (brand_id, model, color, size, upc)
      values (v_brand, coalesce(nullif(btrim(v_line->>'model'), ''), nullif(btrim(v_line->>'upc'), ''), 'Frame'),
              nullif(btrim(v_line->>'color'), ''), nullif(btrim(v_line->>'size'), ''), nullif(btrim(v_line->>'upc'), ''))
      returning id into v_frame;
    end if;
    v_cpl := public.ov_add_customer_po_line(v_cpo, v_frame, v_qty, p_store_id);
    update public.customer_po_lines set source_row = v_line->'row' where id = v_cpl;
  end loop;

  if not exists (select 1 from public.customer_po_lines where customer_po_id = v_cpo) then
    raise exception 'No line in the file has a quantity';
  end if;

  -- One brand PO per brand.
  for v_brand in
    select distinct f.brand_id from public.customer_po_lines l join public.frames f on f.id = l.frame_id
     where l.customer_po_id = v_cpo
  loop
    select * into v_acct from public.store_brand_accounts where store_id = p_store_id and brand_id = v_brand;
    select * into v_b from public.brands where id = v_brand;
    insert into public.brand_pos (our_po_number, customer_po_id, store_brand_account_id, store_id, brand_id,
                                  po_date, brand_discount_pct, customer_discount_pct, profit_type, profit_value)
    values (public.ov_next_number('brand_po'), v_cpo, v_acct.id, p_store_id, v_brand, p_po_date,
            v_acct.brand_discount_pct, v_acct.customer_discount_pct, v_b.profit_type, v_b.profit_value)
    returning id into v_bpo;
    update public.brand_pos set file_name = our_po_number || '.' || v_acct.po_file_type where id = v_bpo;
    insert into public.brand_po_lines (brand_po_id, customer_po_line_id, frame_id, qty_ordered)
    select v_bpo, l.id, l.frame_id, l.quantity
      from public.customer_po_lines l join public.frames f on f.id = l.frame_id
     where l.customer_po_id = v_cpo and f.brand_id = v_brand
     order by l.created_at, l.id;
  end loop;
  return v_cpo;
end $$;

-- ---------------------------------------------------------------------------
-- Brand PO steps
-- ---------------------------------------------------------------------------
create or replace function public.ov_submit_brand_po(p_brand_po_id uuid, p_submitted_on date)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ov_require_internal();
  update public.brand_pos set submitted_on = coalesce(p_submitted_on, current_date)
   where id = p_brand_po_id and submitted_on is null;
  if not found then raise exception 'That brand PO is already submitted'; end if;
  perform public.ov_refresh_brand_po_status(p_brand_po_id);
end $$;

-- The discounts and profit used for this PO. They can change until the PO is invoiced.
create or replace function public.ov_update_brand_po_pricing(
  p_brand_po_id uuid, p_brand_discount_pct numeric, p_customer_discount_pct numeric,
  p_profit_type public.profit_type, p_profit_value numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ov_require_internal();
  if exists (select 1 from public.customer_invoices i join public.receivings r on r.id = i.receiving_id
              where r.brand_po_id = p_brand_po_id) then
    raise exception 'This PO is already invoiced, so its pricing is locked';
  end if;
  update public.brand_pos set brand_discount_pct = p_brand_discount_pct,
         customer_discount_pct = p_customer_discount_pct, profit_type = p_profit_type, profit_value = p_profit_value
   where id = p_brand_po_id;
  -- Received but not yet invoiced lines take the new brand discount.
  -- (receiving_lines are history and never change, so the cost is worked out again at invoicing.)
end $$;

-- p_lines: [{"brand_po_line_id": uuid, "status": "in_stock"|"backordered"|"discontinued"|"pending", "note": text}]
-- Discontinued closes whatever is still open on the line; it cannot be undone.
create or replace function public.ov_set_line_statuses(p_brand_po_id uuid, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v jsonb; l public.brand_po_lines; v_status public.line_status; v_open integer;
begin
  perform public.ov_require_internal();
  for v in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    select * into l from public.brand_po_lines where id = (v->>'brand_po_line_id')::uuid for update;
    if not found or l.brand_po_id <> p_brand_po_id then raise exception 'A line is not on this PO'; end if;
    v_status := (v->>'status')::public.line_status;
    if l.line_status = 'discontinued' and v_status <> 'discontinued' then
      raise exception 'A discontinued line cannot be reopened';
    end if;
    update public.brand_po_lines set line_status = v_status,
           status_note = coalesce(nullif(btrim(v->>'note'), ''), status_note)
     where id = l.id;
    v_open := l.qty_ordered - l.qty_received - l.qty_closed;
    if v_status = 'discontinued' and v_open > 0 then
      insert into public.back_order_closures (brand_po_line_id, quantity, reason, note)
      values (l.id, v_open, 'discontinued', coalesce(nullif(btrim(v->>'note'), ''), 'Discontinued by the brand'));
    end if;
  end loop;
  perform public.ov_refresh_brand_po_status(p_brand_po_id);
end $$;

-- ---------------------------------------------------------------------------
-- Receive against the brand invoice. The items are shipped on to the customer the same day, so this also
-- records the shipment.
-- p_lines: [{"brand_po_line_id": uuid, "quantity": int, "list_cost": "100.00", "net_amount": "80.00" | null,
--            "backordered": true | null, "codes": ["ZX12-34", ...] | null}, ...]   backordered: the invoice says the rest is on back order.
-- ---------------------------------------------------------------------------
create or replace function public.ov_receive_and_ship(
  p_brand_po_id uuid, p_received_on date, p_brand_invoice_number text, p_document_id uuid,
  p_carrier text, p_tracking_number text, p_notes text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_bpo public.brand_pos;
  v_id uuid;
  v jsonb;
  v_count integer := 0;
  v_list numeric;
  v_net numeric;
  v_qty integer;
begin
  perform public.ov_require_internal();
  select * into v_bpo from public.brand_pos where id = p_brand_po_id;
  if not found then raise exception 'Brand PO not found'; end if;
  if v_bpo.brand_discount_pct is null then raise exception 'Set the brand discount for this PO first'; end if;
  if coalesce(btrim(p_brand_invoice_number), '') = '' then raise exception 'The brand invoice number is required'; end if;

  insert into public.receivings (brand_po_id, received_on, brand_invoice_number, document_id, notes)
  values (p_brand_po_id, p_received_on, btrim(p_brand_invoice_number), p_document_id, p_notes)
  returning id into v_id;

  for v in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    v_qty := coalesce((v->>'quantity')::integer, 0);
    if v_qty <= 0 then continue; end if;
    v_list := nullif(v->>'list_cost', '')::numeric;
    if v_list is null or v_list < 0 then
      raise exception 'Enter the brand invoice price for every item received';
    end if;
    v_net := nullif(replace(v->>'net_amount', ',', ''), '')::numeric;
    insert into public.receiving_lines (receiving_id, brand_po_line_id, quantity, list_cost, net_unit_cost, net_amount)
    values (v_id, (v->>'brand_po_line_id')::uuid, v_qty, v_list,
            case when v_net is not null then round(v_net / v_qty, 4) else public.ov_our_cost(v_list, v_bpo.brand_discount_pct) end,
            v_net);
    -- Something arrived, so it was in stock; the rest may be on back order.
    update public.brand_po_lines set line_status =
             case when coalesce((v->>'backordered')::boolean, false) and qty_received + qty_closed < qty_ordered
                  then 'backordered'::public.line_status else 'in_stock'::public.line_status end
     where id = (v->>'brand_po_line_id')::uuid and line_status <> 'discontinued';
    -- Remember the brand's product codes for this frame, so the next invoice matches by itself.
    if jsonb_typeof(v->'codes') = 'array' then
      update public.frames f
         set brand_codes = (select array(select distinct c from unnest(f.brand_codes || array(
                              select upper(btrim(x)) from jsonb_array_elements_text(v->'codes') x where btrim(x) <> '')) c order by c))
       where f.id = (select frame_id from public.brand_po_lines where id = (v->>'brand_po_line_id')::uuid);
    end if;
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'Check off or scan at least one item'; end if;

  insert into public.shipments (receiving_id, shipped_on, carrier, tracking_number)
  values (v_id, p_received_on, nullif(btrim(p_carrier), ''), nullif(btrim(p_tracking_number), ''));
  return v_id;
end $$;

-- Same check as before, with the frame's name in the message.
create or replace function public.ov_on_receiving_line() returns trigger
language plpgsql security definer set search_path = public as $$
declare v public.brand_po_lines; v_po uuid; v_name text;
begin
  select brand_po_id into v_po from public.receivings where id = new.receiving_id;
  select * into v from public.brand_po_lines where id = new.brand_po_line_id for update;
  if v.brand_po_id <> v_po then raise exception 'That line is on a different brand PO'; end if;
  if new.quantity > v.qty_ordered - v.qty_received - v.qty_closed then
    select concat_ws(' ', model, color, size) into v_name from public.frames where id = v.frame_id;
    raise exception 'Cannot receive % of %: only % still open', new.quantity, v_name,
      v.qty_ordered - v.qty_received - v.qty_closed;
  end if;
  update public.brand_po_lines set qty_received = qty_received + new.quantity where id = v.id;
  perform public.ov_refresh_brand_po_status(v.brand_po_id);
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Invoices: prices from the brand invoice and the PO's pricing when it has them; older POs keep the
-- typed list cost and the customer's markup.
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
-- Price check before receiving: for brand invoice prices, what we pay, what the customer pays, and whether
-- that matches what the customer expects (their PO's price column = their price before our profit) and
-- what the brand charged us (the invoice's discounted price).
-- p_lines: [{"brand_po_line_id": uuid, "list_cost": "100.00", "invoice_net": "80.00" | null}, ...]
-- ---------------------------------------------------------------------------
create or replace function public.ov_preview_prices(p_brand_po_id uuid, p_lines jsonb)
returns table (brand_po_line_id uuid, our_cost text, invoice_net text, cost_differs boolean,
               customer_before_profit text, expected text, expected_differs boolean, customer_price text)
language plpgsql stable security definer set search_path = public as $$
declare v_bpo public.brand_pos; v_col text;
begin
  perform public.ov_require_internal();
  select * into v_bpo from public.brand_pos where id = p_brand_po_id;
  select c.import_columns->>'expected_price' into v_col
    from public.customer_pos cp join public.customers c on c.id = cp.customer_id where cp.id = v_bpo.customer_po_id;
  return query
  select l.id,
         round(public.ov_our_cost(x.list, coalesce(v_bpo.brand_discount_pct, 0)), 2)::text,
         x.net::text,
         x.net is not null and abs(round(public.ov_our_cost(x.list, coalesce(v_bpo.brand_discount_pct, 0)), 2) - x.net) > 0.01,
         round(x.list * (1 - v_bpo.customer_discount_pct / 100), 2)::text,
         e.expected::text,
         e.expected is not null and abs(round(x.list * (1 - v_bpo.customer_discount_pct / 100), 2) - e.expected) > 0.01,
         public.ov_customer_price(x.list, v_bpo.customer_discount_pct, coalesce(v_bpo.profit_type, 'pct'), coalesce(v_bpo.profit_value, 0))::text
    from jsonb_to_recordset(p_lines) as j(brand_po_line_id uuid, list_cost text, invoice_net text)
    cross join lateral (select nullif(replace(j.list_cost, ',', ''), '')::numeric as list,
                               nullif(replace(j.invoice_net, ',', ''), '')::numeric as net) x
    join public.brand_po_lines l on l.id = j.brand_po_line_id and l.brand_po_id = p_brand_po_id
    join public.customer_po_lines cpl on cpl.id = l.customer_po_line_id
    cross join lateral (select case when v_col is not null and cpl.source_row->>v_col ~ '^\s*\$?[0-9,]+(\.[0-9]+)?\s*$'
                                    then replace(replace(btrim(cpl.source_row->>v_col), '$', ''), ',', '')::numeric end as expected) e
   where x.list is not null;
end $$;

-- ---------------------------------------------------------------------------
-- Read views
-- ---------------------------------------------------------------------------
drop view public.v_brand_po_lines;
create view public.v_brand_po_lines with (security_invoker = true) as
select l.id, l.brand_po_id, l.customer_po_line_id, l.frame_id,
       concat_ws(' ', f.model, f.color, f.size) as frame, f.upc,
       l.qty_ordered, l.qty_received, l.qty_closed,
       l.qty_ordered - l.qty_received - l.qty_closed as qty_back_ordered,
       l.list_cost::text as list_cost, l.rule_discounts, l.discount_overridden,
       l.override_discount_pct::text as override_discount_pct, l.override_note,
       l.effective_discount_pct::text as effective_discount_pct, l.net_unit_cost::text as net_unit_cost,
       round(l.net_unit_cost * l.qty_ordered, 2)::text as line_cost,
       l.line_status, l.status_note,
       case when l.qty_received = l.qty_ordered then 'shipped'
            when l.line_status = 'discontinued' then 'discontinued'
            when l.qty_received > 0 then 'partially_shipped'
            else l.line_status::text end as shown_status,
       cpl.source_row, f.brand_codes
  from public.brand_po_lines l
  join public.frames f on f.id = l.frame_id
  join public.customer_po_lines cpl on cpl.id = l.customer_po_line_id;

drop view public.v_brand_pos;
create view public.v_brand_pos with (security_invoker = true) as
select bp.id, bp.our_po_number, bp.store_po_number, bp.po_date, bp.status, bp.notes,
       bp.customer_po_id, cp.po_number as customer_po_number, c.company_name as customer,
       bp.store_id, s.name as store, bp.brand_id, b.name as brand, a.account_number,
       coalesce(sum(l.qty_ordered), 0) as qty_ordered, coalesce(sum(l.qty_received), 0) as qty_received,
       coalesce(sum(l.qty_ordered - l.qty_received - l.qty_closed), 0) as qty_back_ordered,
       round(coalesce(sum(l.net_unit_cost * l.qty_ordered), 0), 2)::text as store_cost,
       bool_or(l.discount_overridden) as has_override,
       bp.brand_discount_pct::text as brand_discount_pct, bp.customer_discount_pct::text as customer_discount_pct,
       bp.profit_type, bp.profit_value::text as profit_value, bp.file_name, bp.submitted_on,
       count(*) filter (where l.line_status = 'backordered' and l.qty_ordered > l.qty_received + l.qty_closed) as lines_backordered
  from public.brand_pos bp
  join public.customer_pos cp on cp.id = bp.customer_po_id
  join public.customers c on c.id = cp.customer_id
  join public.stores s on s.id = bp.store_id
  join public.brands b on b.id = bp.brand_id
  join public.store_brand_accounts a on a.id = bp.store_brand_account_id
  left join public.brand_po_lines l on l.brand_po_id = bp.id
 group by bp.id, cp.po_number, c.company_name, s.name, b.name, a.account_number;

drop view public.v_back_orders;
create view public.v_back_orders with (security_invoker = true) as
select l.id as brand_po_line_id, bp.id as brand_po_id, bp.our_po_number, bp.store_po_number, bp.po_date,
       current_date - bp.po_date as age_days,
       b.name as brand, s.name as store, a.account_number,
       cp.id as customer_po_id, cp.po_number as customer_po_number, c.company_name as customer,
       concat_ws(' ', f.model, f.color, f.size) as frame, f.upc,
       l.qty_ordered, l.qty_received, l.qty_closed,
       l.qty_ordered - l.qty_received - l.qty_closed as qty_open,
       l.line_status
  from public.brand_po_lines l
  join public.brand_pos bp on bp.id = l.brand_po_id
  join public.brands b on b.id = bp.brand_id
  join public.stores s on s.id = bp.store_id
  join public.store_brand_accounts a on a.id = bp.store_brand_account_id
  join public.customer_pos cp on cp.id = bp.customer_po_id
  join public.customers c on c.id = cp.customer_id
  join public.frames f on f.id = l.frame_id
 where l.qty_ordered - l.qty_received - l.qty_closed > 0
   and (bp.submitted_on is not null or bp.store_po_number is not null or l.list_cost is not null);

grant select on public.v_brand_po_lines, public.v_brand_pos, public.v_back_orders to authenticated;
grant execute on function public.ov_customer_price(numeric, numeric, public.profit_type, numeric),
  public.ov_our_cost(numeric, numeric), public.ov_normalize_upc(text),
  public.ov_import_customer_po(uuid, uuid, text, date, uuid, jsonb, jsonb),
  public.ov_submit_brand_po(uuid, date),
  public.ov_update_brand_po_pricing(uuid, numeric, numeric, public.profit_type, numeric),
  public.ov_set_line_statuses(uuid, jsonb),
  public.ov_receive_and_ship(uuid, date, text, uuid, text, text, text, jsonb),
  public.ov_preview_prices(uuid, jsonb) to authenticated;
revoke execute on function public.ov_customer_price(numeric, numeric, public.profit_type, numeric),
  public.ov_our_cost(numeric, numeric), public.ov_normalize_upc(text),
  public.ov_import_customer_po(uuid, uuid, text, date, uuid, jsonb, jsonb),
  public.ov_submit_brand_po(uuid, date),
  public.ov_update_brand_po_pricing(uuid, numeric, numeric, public.profit_type, numeric),
  public.ov_set_line_statuses(uuid, jsonb),
  public.ov_receive_and_ship(uuid, date, text, uuid, text, text, text, jsonb),
  public.ov_preview_prices(uuid, jsonb) from anon, public;
