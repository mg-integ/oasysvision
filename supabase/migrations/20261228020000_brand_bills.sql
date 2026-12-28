-- Upcoming bills (owner, 28 Dec 2026): what is owed on the brands' invoices and when, from the payment terms
-- printed on each invoice.
--   One bill per brand invoice and store account. The store places the order on its own account, so the bill is
--   the store's to the brand. Marking it paid records only that; what we owe the store (v_store_balances) and
--   the profit split are not touched.
--   A bill has one due date, or several for split terms ("Net 30, 60, 90"): equal parts, the last takes the cent.
--   The amount is the invoice's printed total (freight and tax included) or, without one, what was received.

create table public.brand_bills (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  brand_id uuid not null references public.brands (id),
  invoice_number text check (btrim(invoice_number) <> ''),   -- empty when only the file was uploaded
  invoice_date date not null,
  terms text,
  amount numeric(14,2) not null check (amount >= 0),
  amount_printed boolean not null,      -- false: worked out from the frames received
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create unique index on public.brand_bills (store_id, brand_id, lower(invoice_number));

create table public.brand_bill_dues (
  id uuid primary key default gen_random_uuid(),
  brand_bill_id uuid not null references public.brand_bills (id) on delete cascade,
  due_date date,                        -- empty: the invoice's terms are not known yet
  amount numeric(14,2) not null check (amount > 0),
  paid_on date,
  reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index on public.brand_bill_dues (brand_bill_id);

alter table public.receivings add column brand_bill_id uuid references public.brand_bills (id);
create index on public.receivings (brand_bill_id);

do $$
declare t text;
begin
  foreach t in array array['brand_bills', 'brand_bill_dues'] loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.ov_set_updated_at()', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.ov_audit()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('create policy internal_read on public.%I for select to authenticated using (public.ov_is_internal())', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- What the frames received on a bill cost, plus any brand shipping and tax recorded with them.
create or replace function public.ov_bill_received_amount(p_bill_id uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(coalesce(rl.net_amount, round(coalesce(rl.net_unit_cost, bpl.net_unit_cost, 0) * rl.quantity, 2)))
                     from public.receivings r
                     join public.receiving_lines rl on rl.receiving_id = r.id
                     join public.brand_po_lines bpl on bpl.id = rl.brand_po_line_id
                    where r.brand_bill_id = p_bill_id), 0)
       + coalesce((select sum(brand_invoice_shipping + brand_invoice_tax) from public.receivings where brand_bill_id = p_bill_id), 0)
$$;

-- Spreads whatever is not paid yet over the given dates. No dates: one part with no due date.
create or replace function public.ov_bill_schedule(p_bill_id uuid, p_dates date[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_rest numeric; v_dates date[]; n integer; v_part numeric;
begin
  delete from public.brand_bill_dues where brand_bill_id = p_bill_id and paid_on is null;
  select b.amount - coalesce((select sum(amount) from public.brand_bill_dues where brand_bill_id = b.id), 0)
    into v_rest from public.brand_bills b where b.id = p_bill_id;
  if v_rest <= 0 then return; end if;
  v_dates := array(select distinct d from unnest(p_dates) d where d is not null order by d);
  n := cardinality(v_dates);
  if n = 0 then v_dates := array[null::date]; n := 1; end if;
  v_part := trunc(v_rest / n, 2);
  for i in 1..n loop
    if i = n then v_part := v_rest - v_part * (n - 1); end if;
    if v_part > 0 then
      insert into public.brand_bill_dues (brand_bill_id, due_date, amount) values (p_bill_id, v_dates[i], v_part);
    end if;
  end loop;
end $$;

-- The unpaid due dates a bill has now; after everything is paid, its last one.
create or replace function public.ov_bill_open_dates(p_bill_id uuid) returns date[]
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.brand_bill_dues where brand_bill_id = p_bill_id and paid_on is null)
              then array(select due_date from public.brand_bill_dues
                          where brand_bill_id = p_bill_id and paid_on is null and due_date is not null)
              else array(select max(due_date) from public.brand_bill_dues where brand_bill_id = p_bill_id) end
$$;

create or replace function public.ov_bill_dates(p jsonb) returns date[]
language sql immutable as $$
  select array(select x::date from jsonb_array_elements_text(
    case when jsonb_typeof(p->'due_dates') = 'array' then p->'due_dates' else '[]' end) x where x <> '')
$$;

-- Receives against the brand invoice (ov_receive_and_ship) and records its bill, together or not at all.
-- p_bill: {"invoice_date": date, "terms": text|null, "due_dates": [date, ...], "total": "123.45"|null}
-- An invoice that covers several POs is one bill: receiving the next PO adds to it instead of making another.
create or replace function public.ov_receive_with_bill(
  p_brand_po_id uuid, p_received_on date, p_brand_invoice_number text, p_document_id uuid,
  p_carrier text, p_tracking_number text, p_notes text, p_lines jsonb, p_bill jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_rec uuid; v_bpo public.brand_pos; v_bill public.brand_bills;
  v_total numeric := nullif(p_bill->>'total', '')::numeric;
  v_date date := nullif(p_bill->>'invoice_date', '')::date;
  v_dates date[] := public.ov_bill_dates(p_bill);
begin
  perform public.ov_require_internal();
  if v_date is null then raise exception 'Enter the date on the brand invoice'; end if;
  if v_total < 0 then raise exception 'The invoice total cannot be negative'; end if;
  v_rec := public.ov_receive_and_ship(p_brand_po_id, p_received_on, p_brand_invoice_number, p_document_id,
                                      p_carrier, p_tracking_number, p_notes, p_lines);
  select * into v_bpo from public.brand_pos where id = p_brand_po_id;

  select * into v_bill from public.brand_bills
   where store_id = v_bpo.store_id and brand_id = v_bpo.brand_id
     and lower(invoice_number) = lower(btrim(p_brand_invoice_number)) for update;
  if not found then
    insert into public.brand_bills (store_id, brand_id, invoice_number, invoice_date, terms, amount, amount_printed)
    values (v_bpo.store_id, v_bpo.brand_id, nullif(btrim(p_brand_invoice_number), ''), v_date,
            nullif(btrim(p_bill->>'terms'), ''), coalesce(v_total, 0), v_total is not null)
    returning * into v_bill;
  else
    -- The same invoice again: its dates stay unless they were missing.
    if cardinality(public.ov_bill_open_dates(v_bill.id)) > 0 then v_dates := public.ov_bill_open_dates(v_bill.id);
    else update public.brand_bills set invoice_date = v_date, terms = coalesce(nullif(btrim(p_bill->>'terms'), ''), terms)
          where id = v_bill.id;
    end if;
    if v_total is not null and not v_bill.amount_printed then
      update public.brand_bills set amount = v_total, amount_printed = true where id = v_bill.id;
      v_bill.amount_printed := true;
    end if;
  end if;
  update public.receivings set brand_bill_id = v_bill.id where id = v_rec;
  if not v_bill.amount_printed then
    update public.brand_bills set amount = public.ov_bill_received_amount(id) where id = v_bill.id;
  end if;
  perform public.ov_bill_schedule(v_bill.id, v_dates);
  return v_rec;
end $$;

-- Corrects a bill. Parts already paid stay as they are; the rest is spread over the dates given.
create or replace function public.ov_update_bill(p_bill_id uuid, p_bill jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_total numeric := nullif(p_bill->>'total', '')::numeric; v_date date := nullif(p_bill->>'invoice_date', '')::date; v_paid numeric;
begin
  perform public.ov_require_internal();
  perform 1 from public.brand_bills where id = p_bill_id for update;
  if not found then raise exception 'Bill not found'; end if;
  if v_date is null then raise exception 'Enter the date on the brand invoice'; end if;
  select coalesce(sum(amount), 0) into v_paid from public.brand_bill_dues where brand_bill_id = p_bill_id and paid_on is not null;
  if v_total < v_paid then raise exception 'The total cannot be less than what is already marked paid'; end if;
  update public.brand_bills
     set invoice_date = v_date, terms = nullif(btrim(p_bill->>'terms'), ''),
         amount = coalesce(v_total, public.ov_bill_received_amount(id)), amount_printed = v_total is not null
   where id = p_bill_id;
  perform public.ov_bill_schedule(p_bill_id, public.ov_bill_dates(p_bill));
end $$;

-- One or several parts at once, all or none.
create or replace function public.ov_pay_bill_dues(p_due_ids uuid[], p_paid_on date, p_reference text) returns integer
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[] := array(select distinct x from unnest(p_due_ids) x); n integer;
begin
  perform public.ov_require_internal();
  if p_paid_on is null then raise exception 'Enter the date it was paid'; end if;
  update public.brand_bill_dues set paid_on = p_paid_on, reference = nullif(btrim(p_reference), '')
   where id = any(v_ids) and paid_on is null;
  get diagnostics n = row_count;
  if n = 0 or n <> cardinality(v_ids) then
    raise exception 'A bill changed or is already marked paid. Check it and try again.';
  end if;
  return n;
end $$;

create or replace function public.ov_unpay_bill_dues(p_due_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[] := array(select distinct x from unnest(p_due_ids) x); n integer;
begin
  perform public.ov_require_internal();
  update public.brand_bill_dues set paid_on = null, reference = null where id = any(v_ids) and paid_on is not null;
  get diagnostics n = row_count;
  if n = 0 or n <> cardinality(v_ids) then raise exception 'That bill is not marked paid'; end if;
  return n;
end $$;

-- Deleting a shipment takes its bill along, or lowers it when other shipments are on the same invoice. A bill
-- marked paid stops the delete, like other money does.
create or replace function public.ov_on_receiving_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
declare b public.brand_bills;
begin
  select * into b from public.brand_bills where id = old.brand_bill_id for update;
  if not found then return null; end if;
  if not exists (select 1 from public.receivings where brand_bill_id = b.id) then
    if exists (select 1 from public.brand_bill_dues where brand_bill_id = b.id and paid_on is not null) then
      raise exception 'The bill for brand invoice % is marked paid. Mark it unpaid on Upcoming bills first.', coalesce(b.invoice_number, '(no number)');
    end if;
    delete from public.brand_bills where id = b.id;
  elsif not b.amount_printed then
    update public.brand_bills set amount = public.ov_bill_received_amount(id) where id = b.id;
    perform public.ov_bill_schedule(b.id, public.ov_bill_open_dates(b.id));
  end if;
  return null;
end $$;
create trigger bill_after_delete after delete on public.receivings
  for each row when (old.brand_bill_id is not null) execute function public.ov_on_receiving_deleted();

-- Taking items off a shipment lowers a bill that was worked out from them.
create or replace function public.ov_on_receiving_line_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
declare b public.brand_bills; v_dates date[];
begin
  select x.* into b from public.brand_bills x join public.receivings r on r.brand_bill_id = x.id
   where r.id = old.receiving_id and not x.amount_printed for update of x;
  if found then
    v_dates := public.ov_bill_open_dates(b.id);
    update public.brand_bills set amount = public.ov_bill_received_amount(id) where id = b.id;
    perform public.ov_bill_schedule(b.id, v_dates);
  end if;
  return null;
end $$;
create trigger bill_after_delete after delete on public.receiving_lines
  for each row execute function public.ov_on_receiving_line_deleted();

-- Brand invoices received before this: their terms were not saved, so they start with no due date.
do $$
declare g record; v_bill uuid;
begin
  for g in
    select bp.store_id, bp.brand_id, coalesce(nullif(lower(btrim(r.brand_invoice_number)), ''), r.id::text) as k,
           min(nullif(btrim(r.brand_invoice_number), '')) as num, min(r.received_on) as d, array_agg(r.id) as recs
      from public.receivings r join public.brand_pos bp on bp.id = r.brand_po_id
     group by 1, 2, 3
  loop
    insert into public.brand_bills (store_id, brand_id, invoice_number, invoice_date, amount, amount_printed)
    values (g.store_id, g.brand_id, g.num, g.d, 0, false) returning id into v_bill;
    update public.receivings set brand_bill_id = v_bill where id = any(g.recs);
    update public.brand_bills set amount = public.ov_bill_received_amount(id) where id = v_bill;
    perform public.ov_bill_schedule(v_bill, null);
  end loop;
end $$;

-- Every part of every bill, with when it falls due.
create view public.v_bill_dues with (security_invoker = true) as
select d.id, d.brand_bill_id, d.due_date, d.amount::text as amount, d.paid_on, d.reference,
       row_number() over (partition by b.id order by d.due_date nulls last, d.created_at, d.id) as part,
       count(*) over (partition by b.id) as parts,
       b.invoice_number, b.invoice_date, b.terms, b.amount::text as bill_amount, b.amount_printed,
       b.store_id, s.name as store, b.brand_id, br.name as brand, a.account_number,
       d.due_date - current_date as days_left,
       case when d.paid_on is not null then 'paid'
            when d.due_date is null then 'no_date'
            when d.due_date < current_date then 'overdue'
            when d.due_date - current_date <= 7 then 'week'
            when d.due_date - current_date <= 30 then 'month'
            else 'later' end as bucket
  from public.brand_bill_dues d
  join public.brand_bills b on b.id = d.brand_bill_id
  join public.stores s on s.id = b.store_id
  join public.brands br on br.id = b.brand_id
  left join public.store_brand_accounts a on a.store_id = b.store_id and a.brand_id = b.brand_id;

-- Unpaid bills by brand and by when they fall due, plus totals.
create or replace function public.ov_bill_summary()
returns table (brand_id uuid, brand text, bucket text, balance text, parts bigint)
language sql stable security invoker set search_path = public as $$
  with open as (select brand_id, brand, bucket, amount::numeric as amt from public.v_bill_dues where bucket <> 'paid')
  select brand_id, brand, bucket, sum(amt)::text, count(*) from open group by brand_id, brand, bucket
  union all
  select null, 'Total', bucket, sum(amt)::text, count(*) from open group by bucket
$$;

revoke all on public.v_bill_dues from anon, authenticated;
grant select on public.v_bill_dues to authenticated;
revoke execute on function public.ov_bill_received_amount(uuid), public.ov_bill_schedule(uuid, date[]),
  public.ov_bill_open_dates(uuid), public.ov_bill_dates(jsonb), public.ov_on_receiving_deleted(),
  public.ov_on_receiving_line_deleted(),
  public.ov_receive_with_bill(uuid, date, text, uuid, text, text, text, jsonb, jsonb), public.ov_update_bill(uuid, jsonb),
  public.ov_pay_bill_dues(uuid[], date, text), public.ov_unpay_bill_dues(uuid[]), public.ov_bill_summary() from anon, authenticated, public;
grant execute on function public.ov_receive_with_bill(uuid, date, text, uuid, text, text, text, jsonb, jsonb),
  public.ov_update_bill(uuid, jsonb), public.ov_pay_bill_dues(uuid[], date, text), public.ov_unpay_bill_dues(uuid[]),
  public.ov_bill_summary() to authenticated;
