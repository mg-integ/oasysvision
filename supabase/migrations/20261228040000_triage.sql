-- Triage (owner, 28 Dec 2026): items a brand invoiced that are not on the PO.
--   While receiving, a scanned item that isn't on the PO goes to a Triage PO: one per receiving, with its own number.
--   There each item gets a name, a label and the customer to bill. Billing it makes the real records (a line on a
--   customer PO, a brand PO, a received shipment), so it is priced, invoiced and paid out like any other frame.
--   Until then it is only on the brand's bill. An item can also be closed without billing, or moved back.

insert into public.number_sequences (name, prefix) values ('triage', 'OV-TR-');

create table public.triage_pos (
  id uuid primary key default gen_random_uuid(),
  triage_number text not null unique,
  store_brand_account_id uuid not null references public.store_brand_accounts (id),
  store_id uuid not null references public.stores (id),
  brand_id uuid not null references public.brands (id),
  brand_po_id uuid references public.brand_pos (id) on delete set null,   -- the PO being received, if any
  received_on date not null,
  brand_invoice_number text check (btrim(brand_invoice_number) <> ''),
  document_id uuid references public.documents (id),
  brand_bill_id uuid references public.brand_bills (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (brand_invoice_number is not null or document_id is not null)
);
create index on public.triage_pos (brand_bill_id);
create index on public.triage_pos (document_id);

create table public.triage_lines (
  id uuid primary key default gen_random_uuid(),
  triage_po_id uuid not null references public.triage_pos (id) on delete cascade,
  description text not null check (btrim(description) <> ''),
  upc text,
  codes text[] not null default '{}',                          -- the brand's product codes from its invoice
  quantity integer not null check (quantity > 0),
  list_cost numeric(14,4) check (list_cost >= 0),              -- brand invoice price per frame; needed to bill
  net_amount numeric(14,2) check (net_amount >= 0),            -- what the brand charged for all of them, if printed
  label text,
  customer_id uuid references public.customers (id),           -- who to bill
  closed_on date,                                              -- dealt with, not billed
  customer_po_line_id uuid unique references public.customer_po_lines (id) on delete set null,  -- set once billed
  created_at timestamptz not null default clock_timestamp(),  -- keeps the order they were scanned in
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (closed_on is null or customer_po_line_id is null)
);
create index on public.triage_lines (triage_po_id);
create index on public.triage_lines (customer_id);

do $$
declare t text;
begin
  foreach t in array array['triage_pos', 'triage_lines'] loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.ov_set_updated_at()', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.ov_audit()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('create policy internal_read on public.%I for select to authenticated using (public.ov_is_internal())', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- The brand's bill covers items in triage too.
-- ---------------------------------------------------------------------------
-- As before, plus items in triage. Billed ones are counted through the shipment they became.
create or replace function public.ov_bill_received_amount(p_bill_id uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(coalesce(rl.net_amount, round(coalesce(rl.net_unit_cost, bpl.net_unit_cost, 0) * rl.quantity, 2)))
                     from public.receivings r
                     join public.receiving_lines rl on rl.receiving_id = r.id
                     join public.brand_po_lines bpl on bpl.id = rl.brand_po_line_id
                    where r.brand_bill_id = p_bill_id), 0)
       + coalesce((select sum(brand_invoice_shipping + brand_invoice_tax) from public.receivings where brand_bill_id = p_bill_id), 0)
       + coalesce((select sum(coalesce(l.net_amount, round(public.ov_our_cost(l.list_cost, a.brand_discount_pct) * l.quantity, 2)))
                     from public.triage_pos t
                     join public.triage_lines l on l.triage_po_id = t.id
                     join public.store_brand_accounts a on a.id = t.store_brand_account_id
                    where t.brand_bill_id = p_bill_id and l.customer_po_line_id is null), 0)
$$;

-- Works a bill's amount out again when the invoice's total was not printed. Its due dates stay.
create or replace function public.ov_refresh_bill(p_bill_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_dates date[];
begin
  perform 1 from public.brand_bills where id = p_bill_id and not amount_printed for update;
  if not found then return; end if;
  v_dates := public.ov_bill_open_dates(p_bill_id);
  update public.brand_bills set amount = public.ov_bill_received_amount(id) where id = p_bill_id;
  perform public.ov_bill_schedule(p_bill_id, v_dates);
end $$;

-- The bill for a brand invoice: the one already on file for that number, or a new one. Returns the due dates to use.
-- (Taken out of ov_receive_with_bill, unchanged, so an invoice with nothing on the PO gets its bill the same way.)
create or replace function public.ov_open_bill(
  p_store_id uuid, p_brand_id uuid, p_brand_invoice_number text, p_bill jsonb, out bill_id uuid, out dates date[])
language plpgsql security definer set search_path = public as $$
declare
  v_bill public.brand_bills;
  v_total numeric := nullif(p_bill->>'total', '')::numeric;
  v_date date := nullif(p_bill->>'invoice_date', '')::date;
begin
  if v_date is null then raise exception 'Enter the date on the brand invoice'; end if;
  if v_total < 0 then raise exception 'The invoice total cannot be negative'; end if;
  dates := public.ov_bill_dates(p_bill);
  select * into v_bill from public.brand_bills
   where store_id = p_store_id and brand_id = p_brand_id
     and lower(invoice_number) = lower(btrim(p_brand_invoice_number)) for update;
  if not found then
    insert into public.brand_bills (store_id, brand_id, invoice_number, invoice_date, terms, amount, amount_printed)
    values (p_store_id, p_brand_id, nullif(btrim(p_brand_invoice_number), ''), v_date,
            nullif(btrim(p_bill->>'terms'), ''), coalesce(v_total, 0), v_total is not null)
    returning * into v_bill;
  else
    -- The same invoice again: its dates stay unless they were missing.
    if cardinality(public.ov_bill_open_dates(v_bill.id)) > 0 then dates := public.ov_bill_open_dates(v_bill.id);
    else update public.brand_bills set invoice_date = v_date, terms = coalesce(nullif(btrim(p_bill->>'terms'), ''), terms)
          where id = v_bill.id;
    end if;
    if v_total is not null and not v_bill.amount_printed then
      update public.brand_bills set amount = v_total, amount_printed = true where id = v_bill.id;
    end if;
  end if;
  bill_id := v_bill.id;
end $$;

create or replace function public.ov_fill_bill(p_bill_id uuid, p_dates date[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.brand_bills set amount = public.ov_bill_received_amount(id) where id = p_bill_id and not amount_printed;
  perform public.ov_bill_schedule(p_bill_id, p_dates);
end $$;

-- As before, through the two functions above.
create or replace function public.ov_receive_with_bill(
  p_brand_po_id uuid, p_received_on date, p_brand_invoice_number text, p_document_id uuid,
  p_carrier text, p_tracking_number text, p_notes text, p_lines jsonb, p_bill jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_rec uuid; v_bpo public.brand_pos; b record;
begin
  perform public.ov_require_internal();
  if nullif(p_bill->>'invoice_date', '') is null then raise exception 'Enter the date on the brand invoice'; end if;
  v_rec := public.ov_receive_and_ship(p_brand_po_id, p_received_on, p_brand_invoice_number, p_document_id,
                                      p_carrier, p_tracking_number, p_notes, p_lines);
  select * into v_bpo from public.brand_pos where id = p_brand_po_id;
  select * into b from public.ov_open_bill(v_bpo.store_id, v_bpo.brand_id, p_brand_invoice_number, p_bill);
  update public.receivings set brand_bill_id = b.bill_id where id = v_rec;
  perform public.ov_fill_bill(b.bill_id, b.dates);
  return v_rec;
end $$;

-- As before, but a bill stays while a Triage PO is on it. Now also runs when a Triage PO is deleted.
create or replace function public.ov_on_receiving_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
declare b public.brand_bills;
begin
  select * into b from public.brand_bills where id = old.brand_bill_id for update;
  if not found then return null; end if;
  if not exists (select 1 from public.receivings where brand_bill_id = b.id)
     and not exists (select 1 from public.triage_pos where brand_bill_id = b.id) then
    if exists (select 1 from public.brand_bill_dues where brand_bill_id = b.id and paid_on is not null) then
      raise exception 'The bill for brand invoice % is marked paid. Mark it unpaid on Upcoming bills first.', coalesce(b.invoice_number, '(no number)');
    end if;
    delete from public.brand_bills where id = b.id;
  else
    perform public.ov_refresh_bill(b.id);
  end if;
  return null;
end $$;
create trigger bill_after_delete after delete on public.triage_pos
  for each row when (old.brand_bill_id is not null) execute function public.ov_on_receiving_deleted();

create or replace function public.ov_on_triage_line() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_po uuid; v_bill uuid;
begin
  v_po := case when tg_op = 'DELETE' then old.triage_po_id else new.triage_po_id end;
  select brand_bill_id into v_bill from public.triage_pos where id = v_po;
  if v_bill is not null then perform public.ov_refresh_bill(v_bill); end if;
  return null;
end $$;
create trigger bill_after_change after insert or delete or update of quantity, list_cost, net_amount, customer_po_line_id
  on public.triage_lines for each row execute function public.ov_on_triage_line();

-- Deleting a shipment deletes its uploaded invoice; skip that while a Triage PO still needs the file.
create or replace function public.ov_keep_triage_document() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.triage_pos where document_id = old.id) then return null; end if;
  return old;
end $$;
create trigger keep_triage_document before delete on public.documents
  for each row execute function public.ov_keep_triage_document();

-- ---------------------------------------------------------------------------
-- Receiving, with what isn't on the PO going to triage. All or nothing.
-- p_brand_po_id: the PO being received, or null when the invoice is for no PO at all; then p_account_id says whose
--                invoice it is.
-- p_extras: [{"code": "scanned", "codes": [...], "description": text, "quantity": int, "list_cost": "100.00"|null,
--             "net_amount": "80.00"|null}, ...]
-- ---------------------------------------------------------------------------
create or replace function public.ov_receive_with_triage(
  p_brand_po_id uuid, p_account_id uuid, p_received_on date, p_brand_invoice_number text, p_document_id uuid,
  p_carrier text, p_tracking_number text, p_notes text, p_lines jsonb, p_bill jsonb, p_extras jsonb,
  out receiving_id uuid, out triage_number text)
language plpgsql security definer set search_path = public as $$
declare v_acct public.store_brand_accounts; v_triage uuid; v_bill uuid; v_dates date[]; v_new boolean := false; v jsonb; v_code text; v_upc text; v_name text; v_codes text[];
begin
  perform public.ov_require_internal();
  if jsonb_array_length(coalesce(p_lines, '[]')) > 0 then
    receiving_id := public.ov_receive_with_bill(p_brand_po_id, p_received_on, p_brand_invoice_number, p_document_id,
                                                p_carrier, p_tracking_number, p_notes, p_lines, p_bill);
    select brand_bill_id into v_bill from public.receivings where id = receiving_id;
  end if;
  if jsonb_array_length(coalesce(p_extras, '[]')) = 0 then
    if receiving_id is null then raise exception 'Check off or scan at least one item'; end if;
    return;
  end if;

  select * into v_acct from public.store_brand_accounts where id = coalesce(
    (select store_brand_account_id from public.brand_pos where id = p_brand_po_id), p_account_id);
  if not found then raise exception 'Choose the store and brand this invoice is for'; end if;
  if p_received_on is null then raise exception 'Enter the date received'; end if;
  if coalesce(btrim(p_brand_invoice_number), '') = '' and p_document_id is null then
    raise exception 'Upload the brand invoice or enter its number';
  end if;
  if v_bill is null then
    select bill_id, dates into v_bill, v_dates
      from public.ov_open_bill(v_acct.store_id, v_acct.brand_id, p_brand_invoice_number, p_bill);
    v_new := true;
  end if;

  triage_number := public.ov_next_number('triage');
  insert into public.triage_pos (triage_number, store_brand_account_id, store_id, brand_id, brand_po_id, received_on,
                                 brand_invoice_number, document_id, brand_bill_id)
  values (triage_number, v_acct.id, v_acct.store_id, v_acct.brand_id, p_brand_po_id, p_received_on,
          nullif(btrim(p_brand_invoice_number), ''), p_document_id, v_bill)
  returning id into v_triage;

  for v in select * from jsonb_array_elements(p_extras) loop
    if coalesce((v->>'quantity')::integer, 0) <= 0 then raise exception 'Enter how many arrived of each item for triage'; end if;
    v_code := nullif(btrim(v->>'code'), '');
    v_codes := array(select distinct upper(btrim(x)) from jsonb_array_elements_text(
                       case when jsonb_typeof(v->'codes') = 'array' then v->'codes' else '[]' end) x where btrim(x) <> '');
    -- A UPC is 8 to 14 digits; anything else scanned is the brand's own code.
    select x into v_upc from unnest(array_prepend(v_code, v_codes)) x
     where x ~ '^[\d\s-]+$' and length(regexp_replace(x, '\D', '', 'g')) between 8 and 14 limit 1;
    if v_code is not null and v_code is distinct from v_upc then v_codes := array(select distinct x from unnest(v_codes || upper(v_code)) x); end if;
    -- Name it from our own frames when we know it, then from the invoice, then the code.
    select concat_ws(' ', model, color, size) into v_name from public.frames f
     where f.brand_id = v_acct.brand_id
       and (public.ov_normalize_upc(f.upc) = public.ov_normalize_upc(v_upc) or f.brand_codes && v_codes)
     order by (public.ov_normalize_upc(f.upc) = public.ov_normalize_upc(v_upc)) desc nulls last limit 1;
    insert into public.triage_lines (triage_po_id, description, upc, codes, quantity, list_cost, net_amount)
    values (v_triage, coalesce(v_name, nullif(btrim(v->>'description'), ''), v_code, v_codes[1], 'Unknown item'), v_upc,
            array(select x from unnest(v_codes) x where v_upc is null or public.ov_normalize_upc(x) is distinct from public.ov_normalize_upc(v_upc)
                                                         or x ~ '[A-Z]'),
            (v->>'quantity')::integer, nullif(v->>'list_cost', '')::numeric, nullif(v->>'net_amount', '')::numeric);
  end loop;
  -- A bill opened just for these items has its due dates set once the amount is known.
  if v_new then perform public.ov_fill_bill(v_bill, v_dates); end if;
end $$;

-- ---------------------------------------------------------------------------
-- Working in triage
-- ---------------------------------------------------------------------------
-- p_lines: [{"id", "description", "upc", "quantity", "list_cost", "net_amount", "label", "customer_id"}, ...]
create or replace function public.ov_save_triage_lines(p_lines jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v jsonb; l public.triage_lines;
begin
  perform public.ov_require_internal();
  for v in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    select * into l from public.triage_lines where id = (v->>'id')::uuid for update;
    if not found or l.customer_po_line_id is not null or l.closed_on is not null then
      raise exception '% is no longer open in triage. Refresh the page and try again.', coalesce(l.description, 'An item');
    end if;
    if coalesce(btrim(v->>'description'), '') = '' then raise exception 'Every item needs a name'; end if;
    if coalesce((v->>'quantity')::integer, 0) <= 0 then raise exception 'Enter a quantity for %', v->>'description'; end if;
    update public.triage_lines
       set description = btrim(v->>'description'), upc = nullif(btrim(v->>'upc'), ''),
           quantity = (v->>'quantity')::integer, list_cost = nullif(v->>'list_cost', '')::numeric,
           net_amount = nullif(v->>'net_amount', '')::numeric, label = nullif(btrim(v->>'label'), ''),
           customer_id = nullif(v->>'customer_id', '')::uuid
     where id = l.id;
  end loop;
end $$;

-- Takes some pieces of an item onto their own line, so they can go to another customer.
create or replace function public.ov_split_triage_line(p_line_id uuid, p_quantity integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare l public.triage_lines; v_net numeric; v_id uuid;
begin
  perform public.ov_require_internal();
  select * into l from public.triage_lines where id = p_line_id for update;
  if not found or l.customer_po_line_id is not null or l.closed_on is not null then raise exception 'That item is no longer open in triage'; end if;
  if p_quantity is null or p_quantity < 1 or p_quantity >= l.quantity then
    raise exception 'Enter how many to split off, from 1 to %', l.quantity - 1;
  end if;
  v_net := round(l.net_amount * p_quantity / l.quantity, 2);
  update public.triage_lines set quantity = quantity - p_quantity, net_amount = net_amount - v_net where id = l.id;
  insert into public.triage_lines (triage_po_id, description, upc, codes, quantity, list_cost, net_amount, label, created_at)
  values (l.triage_po_id, l.description, l.upc, l.codes, p_quantity, l.list_cost, v_net, l.label, l.created_at)
  returning id into v_id;
  return v_id;
end $$;

-- Closed: dealt with and not billed (sent back to the brand, kept...). Can be opened again.
create or replace function public.ov_close_triage_lines(p_line_ids uuid[], p_closed boolean) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform public.ov_require_internal();
  update public.triage_lines set closed_on = case when p_closed then current_date end
   where id = any(p_line_ids) and customer_po_line_id is null and (closed_on is null) = p_closed;
  get diagnostics n = row_count;
  if n = 0 or n <> (select count(distinct x) from unnest(p_line_ids) x) then
    raise exception 'Some of these items changed. Check the list and try again.';
  end if;
  return n;
end $$;

-- For something scanned by mistake. A Triage PO left empty goes too.
create or replace function public.ov_delete_triage_lines(p_line_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; v_pos uuid[]; v_docs uuid[];
begin
  perform public.ov_require_admin();
  v_pos := array(select distinct triage_po_id from public.triage_lines where id = any(p_line_ids));
  perform 1 from public.triage_pos where id = any(v_pos) order by id for update;
  delete from public.triage_lines where id = any(p_line_ids) and customer_po_line_id is null;
  get diagnostics n = row_count;
  if n = 0 or n <> (select count(distinct x) from unnest(p_line_ids) x) then
    raise exception 'Some of these items changed. Check the list and try again.';
  end if;
  v_pos := array(select id from public.triage_pos t where id = any(v_pos)
                  and not exists (select 1 from public.triage_lines where triage_po_id = t.id));
  v_docs := array(select document_id from public.triage_pos where id = any(v_pos) and document_id is not null);
  delete from public.triage_pos where id = any(v_pos);
  delete from public.documents d where d.id = any(v_docs)
     and not exists (select 1 from public.receivings where document_id = d.id)
     and not exists (select 1 from public.customer_pos where document_id = d.id);
  return n;
end $$;

-- Bills items to the customer marked on each. Per Triage PO and customer: finds or makes the customer PO, then a
-- brand PO already submitted, confirmed and received, so what is left is the invoice. The number defaults to the
-- Triage PO's; an existing customer PO with that number gets the items added.
-- They count towards the account's ordering cap but are not refused by it: they already came on the account.
create or replace function public.ov_bill_triage(p_line_ids uuid[], p_customer_po_number text, p_shipped_on date) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[] := array(select distinct x from unnest(p_line_ids) x where x is not null);
  g record; l record; t public.triage_pos; v_cust public.customers; a public.store_brand_accounts; br public.brands;
  v_number text; v_cpo uuid; v_bpo uuid; v_our text; v_frame public.frames; v_cpl uuid; v_bpl uuid; v_rec uuid;
  v_lines jsonb; v_recs uuid[] := '{}'; v_bad text;
begin
  perform public.ov_require_internal();
  if cardinality(v_ids) = 0 then raise exception 'Tick the items to bill'; end if;
  perform 1 from public.triage_pos where id in (select triage_po_id from public.triage_lines where id = any(v_ids)) order by id for update;
  perform 1 from public.triage_lines where id = any(v_ids) order by id for update;
  if (select count(*) from public.triage_lines where id = any(v_ids) and customer_po_line_id is null and closed_on is null)
     <> cardinality(v_ids) then
    raise exception 'Some of these items are no longer open in triage. Refresh the page and try again.';
  end if;
  select string_agg(description, ', ' order by description) into v_bad from public.triage_lines where id = any(v_ids) and customer_id is null;
  if v_bad is not null then raise exception 'Choose who to bill for: %', v_bad; end if;
  select string_agg(description, ', ' order by description) into v_bad from public.triage_lines where id = any(v_ids) and list_cost is null;
  if v_bad is not null then raise exception 'Enter the brand invoice price for: %', v_bad; end if;

  for g in select triage_po_id, customer_id from public.triage_lines where id = any(v_ids) group by 1, 2 order by 1, 2 loop
    select * into t from public.triage_pos where id = g.triage_po_id;
    select * into v_cust from public.customers where id = g.customer_id;
    select * into a from public.store_brand_accounts where id = t.store_brand_account_id;
    select * into br from public.brands where id = t.brand_id;
    v_number := coalesce(nullif(btrim(p_customer_po_number), ''), t.triage_number);

    select id into v_cpo from public.customer_pos where customer_id = v_cust.id and lower(po_number) = lower(v_number) for update;
    if not found then
      if v_cust.ship_to_state is null then raise exception 'Add %''s ship-to state on the customer''s page first', v_cust.company_name; end if;
      insert into public.customer_pos (customer_id, po_number, po_date, ship_to_address, ship_to_state, markup_pct, store_id, notes)
      values (v_cust.id, v_number, t.received_on, v_cust.shipping_address, v_cust.ship_to_state, 0, t.store_id,
              'Billed from triage')
      returning id into v_cpo;
    end if;

    insert into public.brand_pos (our_po_number, customer_po_id, store_brand_account_id, store_id, brand_id, po_date,
                                  brand_discount_pct, customer_discount_pct, profit_type, profit_value, submitted_on, confirmed_on, notes)
    values (public.ov_next_number('brand_po'), v_cpo, a.id, t.store_id, t.brand_id, t.received_on,
            a.brand_discount_pct, a.customer_discount_pct, br.profit_type, br.profit_value, t.received_on, t.received_on,
            'Not ordered: from ' || t.triage_number)
    returning id, our_po_number into v_bpo, v_our;
    update public.brand_pos set file_name = v_our || '.' || a.po_file_type where id = v_bpo;

    v_lines := '[]';
    for l in select * from public.triage_lines
              where id = any(v_ids) and triage_po_id = g.triage_po_id and customer_id = g.customer_id order by created_at, id loop
      -- The frame: by UPC, by the brand's code, by name; else it is added to the brand.
      select * into v_frame from public.frames f where public.ov_normalize_upc(f.upc) = public.ov_normalize_upc(l.upc) limit 1;
      if found and v_frame.brand_id <> t.brand_id then
        raise exception 'UPC % is already a % frame. Check the UPC of %.', l.upc,
          (select name from public.brands where id = v_frame.brand_id), l.description;
      end if;
      if not found and public.ov_normalize_upc(l.upc) is null then
        select * into v_frame from public.frames f where f.brand_id = t.brand_id
           and (f.brand_codes && l.codes or lower(concat_ws(' ', f.model, f.color, f.size)) = lower(l.description))
         order by (f.brand_codes && l.codes) desc, f.id limit 1;
      end if;
      if v_frame.id is null then
        insert into public.frames (brand_id, model, upc) values (t.brand_id, l.description, l.upc) returning * into v_frame;
      end if;
      v_cpl := public.ov_add_customer_po_line(v_cpo, v_frame.id, l.quantity, t.store_id);
      insert into public.brand_po_lines (brand_po_id, customer_po_line_id, frame_id, qty_ordered, line_status)
      values (v_bpo, v_cpl, v_frame.id, l.quantity, 'in_stock') returning id into v_bpl;
      v_lines := v_lines || jsonb_build_object('brand_po_line_id', v_bpl, 'quantity', l.quantity, 'list_cost', l.list_cost::text,
                                               'net_amount', l.net_amount::text, 'codes', to_jsonb(l.codes));
      update public.triage_lines set customer_po_line_id = v_cpl where id = l.id;
    end loop;

    v_rec := public.ov_receive_and_ship(v_bpo, t.received_on, t.brand_invoice_number, t.document_id, null, null,
                                        'From ' || t.triage_number, v_lines);
    update public.receivings set brand_bill_id = t.brand_bill_id where id = v_rec;
    if t.brand_bill_id is not null then perform public.ov_refresh_bill(t.brand_bill_id); end if;
    update public.shipments set shipped_on = coalesce(p_shipped_on, t.received_on) where receiving_id = v_rec;
    v_recs := v_recs || v_rec;
  end loop;
  return v_recs;
end $$;

-- Takes billed items back to triage, undoing what billing them made. Refused once they are on an invoice.
create or replace function public.ov_unbill_triage(p_line_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_cpls uuid[]; v_bpls uuid[]; v_rls uuid[]; v_bpos uuid[]; v_cpos uuid[]; v_bills uuid[]; x uuid;
begin
  perform public.ov_require_admin();
  v_ids := array(select id from public.triage_lines where id = any(p_line_ids) and customer_po_line_id is not null order by id for update);
  if cardinality(v_ids) = 0 or cardinality(v_ids) <> (select count(distinct y) from unnest(p_line_ids) y) then
    raise exception 'Some of these items changed. Check the list and try again.';
  end if;
  v_cpls := array(select customer_po_line_id from public.triage_lines where id = any(v_ids));
  v_bpls := array(select id from public.brand_po_lines where customer_po_line_id = any(v_cpls));
  v_rls := array(select id from public.receiving_lines where brand_po_line_id = any(v_bpls));
  v_bpos := array(select distinct brand_po_id from public.brand_po_lines where id = any(v_bpls));
  v_cpos := array(select distinct customer_po_id from public.customer_po_lines where id = any(v_cpls));
  v_bills := array(select distinct t.brand_bill_id from public.triage_lines l join public.triage_pos t on t.id = l.triage_po_id
                    where l.id = any(v_ids) and t.brand_bill_id is not null);
  -- Refuses invoiced items, and takes the shipment away.
  if cardinality(v_rls) > 0 then perform public.ov_undo_receiving(v_rls); end if;

  perform set_config('ov.deleting', 'on', true);
  delete from public.back_order_closures where brand_po_line_id = any(v_bpls);
  delete from public.brand_po_lines where id = any(v_bpls);
  delete from public.customer_po_lines where id = any(v_cpls);   -- also opens the triage lines again
  delete from public.brand_pos b where id = any(v_bpos) and not exists (select 1 from public.brand_po_lines where brand_po_id = b.id);
  -- Only a customer PO that billing made and nothing else uses.
  delete from public.customer_pos c where id = any(v_cpos) and document_id is null
     and not exists (select 1 from public.customer_po_lines where customer_po_id = c.id)
     and not exists (select 1 from public.brand_pos where customer_po_id = c.id)
     and not exists (select 1 from public.customer_invoices where customer_po_id = c.id);
  foreach x in array v_bpos loop
    if exists (select 1 from public.brand_pos where id = x) then perform public.ov_refresh_brand_po_status(x); end if;
  end loop;
  perform set_config('ov.deleting', '', true);
  foreach x in array v_bills loop perform public.ov_refresh_bill(x); end loop;
  return cardinality(v_ids);
end $$;

create view public.v_triage_lines with (security_invoker = true) as
select l.id, l.triage_po_id, t.triage_number, t.received_on, t.brand_invoice_number, t.document_id, t.brand_bill_id,
       t.store_id, s.name as store, t.brand_id, b.name as brand,
       t.brand_po_id as from_po_id, fp.our_po_number as from_po_number,
       l.description, l.upc, l.codes, l.quantity, l.list_cost::text as list_cost, l.net_amount::text as net_amount,
       l.label, l.customer_id, c.company_name as customer, l.closed_on, l.updated_at, l.created_at,
       case when l.customer_po_line_id is not null then 'billed' when l.closed_on is not null then 'closed' else 'open' end as status,
       public.ov_customer_price(l.list_cost, a.customer_discount_pct, b.profit_type, b.profit_value)::text as bills_at,
       cp.id as customer_po_id, cp.po_number as customer_po_number,
       r.receiving_id, i.id as invoice_id, i.invoice_number
  from public.triage_lines l
  join public.triage_pos t on t.id = l.triage_po_id
  join public.stores s on s.id = t.store_id
  join public.brands b on b.id = t.brand_id
  join public.store_brand_accounts a on a.id = t.store_brand_account_id
  left join public.brand_pos fp on fp.id = t.brand_po_id
  left join public.customers c on c.id = l.customer_id
  left join public.customer_po_lines cpl on cpl.id = l.customer_po_line_id
  left join public.customer_pos cp on cp.id = cpl.customer_po_id
  left join lateral (select rl.receiving_id from public.brand_po_lines bl join public.receiving_lines rl on rl.brand_po_line_id = bl.id
                      where bl.customer_po_line_id = l.customer_po_line_id order by rl.created_at limit 1) r on true
  left join public.customer_invoices i on i.receiving_id = r.receiving_id;

revoke all on public.v_triage_lines from anon, authenticated;
grant select on public.v_triage_lines to authenticated;
revoke execute on function public.ov_refresh_bill(uuid), public.ov_open_bill(uuid, uuid, text, jsonb), public.ov_fill_bill(uuid, date[]),
  public.ov_on_triage_line(), public.ov_keep_triage_document(),
  public.ov_receive_with_triage(uuid, uuid, date, text, uuid, text, text, text, jsonb, jsonb, jsonb),
  public.ov_save_triage_lines(jsonb), public.ov_split_triage_line(uuid, integer), public.ov_close_triage_lines(uuid[], boolean),
  public.ov_delete_triage_lines(uuid[]), public.ov_bill_triage(uuid[], text, date), public.ov_unbill_triage(uuid[])
  from anon, authenticated, public;
grant execute on function public.ov_receive_with_triage(uuid, uuid, date, text, uuid, text, text, text, jsonb, jsonb, jsonb),
  public.ov_save_triage_lines(jsonb), public.ov_split_triage_line(uuid, integer), public.ov_close_triage_lines(uuid[], boolean),
  public.ov_delete_triage_lines(uuid[]), public.ov_bill_triage(uuid[], text, date), public.ov_unbill_triage(uuid[]) to authenticated;
