-- Shipments to customers, made from one or more invoices (owner, 25 Dec 2026).
--   One shipment goes to one customer. An invoice is on one shipment at most.
--   The method's name is copied onto the shipment, so deleting a method never changes past shipments.
-- Not to be confused with public.shipments, which only marks a receiving (a brand invoice's frames) as shipped,
-- so that it can be invoiced.

create table public.shipping_methods (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and name <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create unique index shipping_methods_name_key on public.shipping_methods (lower(name));
insert into public.shipping_methods (name) values ('UPS Ground'), ('FedEx Ground'), ('USPS Priority Mail'), ('Hand delivery');

create table public.customer_shipments (
  id uuid primary key default gen_random_uuid(),
  shipment_number text not null unique,
  shipped_on date not null,
  shipping_method text not null check (btrim(shipping_method) <> ''),
  tracking_number text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table public.customer_shipment_invoices (
  id uuid primary key default gen_random_uuid(),
  customer_shipment_id uuid not null references public.customer_shipments (id) on delete cascade,
  invoice_id uuid not null unique references public.customer_invoices (id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index on public.customer_shipment_invoices (customer_shipment_id);

insert into public.number_sequences (name, prefix) values ('customer_shipment', 'OV-SHP-');

-- A shipment whose last invoice was deleted has nothing in it, so it goes too.
create or replace function public.ov_drop_empty_shipment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.customer_shipments s where s.id = old.customer_shipment_id
     and not exists (select 1 from public.customer_shipment_invoices where customer_shipment_id = s.id);
  return null;
end $$;
create trigger drop_empty_shipment after delete on public.customer_shipment_invoices
  for each row execute function public.ov_drop_empty_shipment();

do $$
declare t text;
begin
  foreach t in array array['shipping_methods', 'customer_shipments', 'customer_shipment_invoices'] loop
    execute format('create trigger audit after insert or update or delete on public.%I
                    for each row execute function public.ov_audit()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('create policy internal_read on public.%I for select to authenticated using (public.ov_is_internal())', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create trigger set_updated_at before update on public.shipping_methods
  for each row execute function public.ov_set_updated_at();
create trigger set_updated_at before update on public.customer_shipments
  for each row execute function public.ov_set_updated_at();

create policy internal_insert on public.shipping_methods for insert to authenticated with check (public.ov_is_internal());
create policy internal_delete on public.shipping_methods for delete to authenticated using (public.ov_is_internal());
grant insert, delete on public.shipping_methods to authenticated;
-- The date, method, tracking number and notes can be corrected; which invoices are in it is fixed.
create policy internal_update on public.customer_shipments for update to authenticated
  using (public.ov_is_internal()) with check (public.ov_is_internal());
grant update (shipped_on, shipping_method, tracking_number, notes) on public.customer_shipments to authenticated;

create or replace function public.ov_create_customer_shipment(
  p_invoice_ids uuid[], p_shipped_on date, p_shipping_method text, p_tracking_number text, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_found integer; v_customers integer; v_taken text; v_id uuid;
begin
  perform public.ov_require_internal();
  v_ids := array(select distinct x from unnest(p_invoice_ids) x where x is not null);
  if cardinality(v_ids) = 0 then raise exception 'Select at least one invoice'; end if;
  if p_shipped_on is null then raise exception 'Enter the ship date'; end if;
  if coalesce(btrim(p_shipping_method), '') = '' then raise exception 'Choose a shipping method'; end if;

  -- Held so none of them can be deleted, or put on another shipment, in the meantime.
  perform 1 from public.customer_invoices where id = any(v_ids) order by id for update;
  select count(*), count(distinct customer_id) into v_found, v_customers from public.customer_invoices where id = any(v_ids);
  if v_found <> cardinality(v_ids) then raise exception 'One of those invoices no longer exists'; end if;
  if v_customers > 1 then raise exception 'One shipment goes to one customer. Select invoices for the same customer.'; end if;
  select string_agg(i.invoice_number, ', ' order by i.invoice_number) into v_taken
    from public.customer_shipment_invoices l join public.customer_invoices i on i.id = l.invoice_id
   where l.invoice_id = any(v_ids);
  if v_taken is not null then raise exception 'Already on a shipment: %', v_taken; end if;

  insert into public.customer_shipments (shipment_number, shipped_on, shipping_method, tracking_number, notes)
  values (public.ov_next_number('customer_shipment'), p_shipped_on, btrim(p_shipping_method),
          nullif(btrim(p_tracking_number), ''), nullif(btrim(p_notes), ''))
  returning id into v_id;
  insert into public.customer_shipment_invoices (customer_shipment_id, invoice_id) select v_id, unnest(v_ids);
  return v_id;
end $$;

-- Its invoices stay, and are ready to ship again.
create or replace function public.ov_delete_customer_shipment(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.ov_require_admin();
  delete from public.customer_shipments where id = p_id;
  if not found then raise exception 'That shipment is already gone'; end if;
end $$;

create view public.v_invoices_to_ship with (security_invoker = true) as
select i.id, i.invoice_number, i.invoice_date, i.customer_id, c.company_name as customer,
       i.customer_po_id, cp.po_number as customer_po_number, i.ship_to_address, i.ship_to_state, i.total::text as total,
       (select coalesce(sum(quantity), 0) from public.customer_invoice_lines where invoice_id = i.id) as quantity
  from public.customer_invoices i
  join public.customers c on c.id = i.customer_id
  join public.customer_pos cp on cp.id = i.customer_po_id
 where not exists (select 1 from public.customer_shipment_invoices where invoice_id = i.id);

create view public.v_customer_shipments with (security_invoker = true) as
select s.id, s.shipment_number, s.shipped_on, s.shipping_method, s.tracking_number, s.notes, s.created_at,
       x.customer_id, x.customer, x.quantity, x.invoices
  from public.customer_shipments s
  cross join lateral (
    select (array_agg(i.customer_id))[1] as customer_id, min(c.company_name) as customer, sum(q.quantity) as quantity,
           jsonb_agg(jsonb_build_object('id', i.id, 'number', i.invoice_number, 'date', i.invoice_date,
             'customer_po_id', i.customer_po_id, 'customer_po_number', cp.po_number, 'quantity', q.quantity,
             'ship_to_address', i.ship_to_address, 'ship_to_state', i.ship_to_state) order by i.invoice_number) as invoices
      from public.customer_shipment_invoices l
      join public.customer_invoices i on i.id = l.invoice_id
      join public.customers c on c.id = i.customer_id
      join public.customer_pos cp on cp.id = i.customer_po_id
      cross join lateral (select coalesce(sum(quantity), 0) as quantity
                            from public.customer_invoice_lines where invoice_id = i.id) q
     where l.customer_shipment_id = s.id
  ) x;

revoke all on public.v_invoices_to_ship, public.v_customer_shipments from anon;
grant select on public.v_invoices_to_ship, public.v_customer_shipments to authenticated;
revoke execute on function public.ov_drop_empty_shipment(), public.ov_delete_customer_shipment(uuid),
  public.ov_create_customer_shipment(uuid[], date, text, text, text) from anon, public;
grant execute on function public.ov_delete_customer_shipment(uuid),
  public.ov_create_customer_shipment(uuid[], date, text, text, text) to authenticated;
