-- Managing the lists (owner, 25 Dec 2026): manufacturers, active / inactive, and deleting customers, stores,
-- brands and manufacturers.
--   Inactive keeps a record and its history but refuses it on new orders. Orders already placed carry on.
--   A customer, store or brand can be deleted only while no order or payment uses it; its own set-up (markups,
--   accounts, terms, rules, frames) goes with it. Only the owner and partner can delete.

-- ---------------------------------------------------------------------------
-- Manufacturers: the companies that make the brands. Each brand can have one.
-- ---------------------------------------------------------------------------
create table public.manufacturers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (btrim(name) <> ''),
  contact_name text,
  email text,
  phone text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create trigger set_updated_at before update on public.manufacturers
  for each row execute function public.ov_set_updated_at();
create trigger audit after insert or update or delete on public.manufacturers
  for each row execute function public.ov_audit();
alter table public.manufacturers enable row level security;
alter table public.manufacturers force row level security;
create policy internal_read on public.manufacturers for select to authenticated using (public.ov_is_internal());
create policy internal_insert on public.manufacturers for insert to authenticated with check (public.ov_is_internal());
create policy internal_update on public.manufacturers for update to authenticated
  using (public.ov_is_internal()) with check (public.ov_is_internal());
revoke all on public.manufacturers from anon;
grant select, insert, update on public.manufacturers to authenticated;

alter table public.brands add column manufacturer_id uuid references public.manufacturers (id);
create index on public.brands (manufacturer_id);

-- ---------------------------------------------------------------------------
-- Changing several records at once. Row-level security decides who may; returns how many changed.
-- ---------------------------------------------------------------------------
create or replace function public.ov_set_active(p_kind text, p_ids uuid[], p_active boolean) returns integer
language plpgsql security invoker set search_path = public as $$
declare v_table text; v_n integer;
begin
  v_table := case p_kind when 'customer' then 'customers' when 'store' then 'stores' when 'brand' then 'brands'
                         when 'frame' then 'frames' when 'manufacturer' then 'manufacturers' end;
  if v_table is null then raise exception 'Unknown kind of record'; end if;
  execute format('update public.%I set active = $1 where id = any($2)', v_table) using p_active, p_ids;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.ov_set_brand_manufacturer(p_ids uuid[], p_manufacturer_id uuid) returns integer
language plpgsql security invoker set search_path = public as $$
declare v_n integer;
begin
  update public.brands set manufacturer_id = p_manufacturer_id where id = any(p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- Inactive records are refused on new orders, whichever way the order is entered.
-- ---------------------------------------------------------------------------
create or replace function public.ov_refuse_inactive_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select company_name into v_name from public.customers where id = new.customer_id and not active;
  if found then raise exception '% is inactive. Mark the customer active first.', v_name; end if;
  return new;
end $$;
create trigger refuse_inactive before insert on public.customer_pos
  for each row execute function public.ov_refuse_inactive_order();

create or replace function public.ov_refuse_inactive_line() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select name into v_name from public.stores where id = new.store_id and not active;
  if found then raise exception '% is inactive. Mark the store active first.', v_name; end if;
  select b.name into v_name from public.frames f join public.brands b on b.id = f.brand_id
   where f.id = new.frame_id and not b.active;
  if found then raise exception '% is inactive. Mark the brand active first.', v_name; end if;
  select concat_ws(' ', model, color, size) into v_name from public.frames where id = new.frame_id and not active;
  if found then raise exception 'Frame % is inactive. Mark it active on its brand''s page first.', v_name; end if;
  return new;
end $$;
create trigger refuse_inactive before insert on public.customer_po_lines
  for each row execute function public.ov_refuse_inactive_line();

-- The inactive frames among these UPCs, so an upload can name them all at once.
create or replace function public.ov_inactive_frames(p_upcs text[]) returns setof text
language sql stable security invoker set search_path = public as $$
  select concat_ws(' ', b.name, f.model, f.color, f.size)
    from public.frames f join public.brands b on b.id = f.brand_id
   where not f.active and public.ov_normalize_upc(f.upc) in (select public.ov_normalize_upc(u) from unnest(p_upcs) u)
   order by 1
$$;

-- ---------------------------------------------------------------------------
-- Deleting. Kinds: customer, store, brand, manufacturer.
--   removes:  the record's own set-up that goes with it, counted
--   uses:     what stands in the way (the first 20) and how many there are in all
--   token:    fingerprint of the above; the delete refuses if anything changed since it was shown
-- ---------------------------------------------------------------------------
create or replace function public.ov_record_delete_preview(p_kind text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_active boolean; v_removes jsonb; v_uses jsonb; v_n integer; v jsonb;
begin
  perform public.ov_require_internal();
  case p_kind
    when 'customer' then select active into v_active from public.customers where id = p_id;
    when 'store' then select active into v_active from public.stores where id = p_id;
    when 'brand' then select active into v_active from public.brands where id = p_id;
    when 'manufacturer' then select active into v_active from public.manufacturers where id = p_id;
    else raise exception 'Unknown kind of record';
  end case;
  if v_active is null then raise exception 'That record is already gone'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('kind', x.k, 'count', x.n) order by x.o), '[]') into v_removes from (
    select 1 as o, 'markup' as k, count(*) as n from public.customer_markup_terms where p_kind = 'customer' and customer_id = p_id
    union all
    select 2, 'frame', count(*) from public.frames where p_kind = 'brand' and brand_id = p_id
    union all
    select 3, 'account', count(*) from public.store_brand_accounts
     where (p_kind = 'store' and store_id = p_id) or (p_kind = 'brand' and brand_id = p_id)
    union all
    select 4, 'share', (select count(*) from public.store_payout_terms where p_kind = 'store' and store_id = p_id)
                     + (select count(*) from public.store_rebate_share_terms where p_kind = 'store' and store_id = p_id)
    union all
    select 5, 'discount_rule', count(*) from public.discount_rules
     where (p_kind = 'brand' and brand_id = p_id)
        or (p_kind = 'store' and store_brand_account_id in (select id from public.store_brand_accounts where store_id = p_id))
    union all
    select 6, 'login', count(*) from public.user_store_access where p_kind = 'store' and store_id = p_id
    union all
    select 7, 'brand', count(*) from public.brands where p_kind = 'manufacturer' and manufacturer_id = p_id
  ) x where x.n > 0;

  with uses as (
    select 1 as o, 'customer_po' as kind, cp.id, cp.po_number as name, cp.po_date as day, null::numeric as amount
      from public.customer_pos cp
     where (p_kind = 'customer' and cp.customer_id = p_id)
        or (p_kind = 'store' and (cp.store_id = p_id
              or exists (select 1 from public.customer_po_lines l where l.customer_po_id = cp.id and l.store_id = p_id)
              or exists (select 1 from public.brand_pos bp where bp.customer_po_id = cp.id and bp.store_id = p_id)))
        or (p_kind = 'brand' and (
              exists (select 1 from public.customer_po_lines l join public.frames f on f.id = l.frame_id
                       where l.customer_po_id = cp.id and f.brand_id = p_id)
              or exists (select 1 from public.brand_pos bp where bp.customer_po_id = cp.id and bp.brand_id = p_id)))
    union all
    select 2, 'payment', id, null, received_on, amount from public.customer_payments
     where p_kind = 'customer' and customer_id = p_id
    union all
    select 3, 'payout', id, null, paid_on, amount from public.store_payouts where p_kind = 'store' and store_id = p_id
  )
  select (select count(*) from uses),
         coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'id', t.id, 'name', t.name, 'date', t.day,
                                               'amount', t.amount::text) order by t.o, t.day desc, t.id), '[]')
    into v_n, v_uses
    from (select * from uses order by o, day desc, id limit 20) t;

  v := jsonb_build_object('removes', v_removes, 'uses', v_uses, 'use_count', v_n);
  return v || jsonb_build_object('active', v_active, 'token', md5(v::text));
end $$;

create or replace function public.ov_record_delete(p_kind text, p_id uuid, p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_accts uuid[];
begin
  perform public.ov_require_admin();
  -- Hold the record first, so no order can start using it between the check and the delete.
  perform 1 from public.customers where p_kind = 'customer' and id = p_id for update;
  perform 1 from public.stores where p_kind = 'store' and id = p_id for update;
  perform 1 from public.brands where p_kind = 'brand' and id = p_id for update;
  perform 1 from public.manufacturers where p_kind = 'manufacturer' and id = p_id for update;

  v := public.ov_record_delete_preview(p_kind, p_id);
  if (v->>'use_count')::integer > 0 then
    raise exception 'Orders or payments still use this. Delete those first, or mark it inactive.';
  end if;
  if v->>'token' is distinct from p_token then
    raise exception 'This changed since you opened it. Check what will be deleted and try again.';
  end if;

  if p_kind = 'customer' then
    delete from public.customer_markup_terms where customer_id = p_id;
    delete from public.customers where id = p_id;
  elsif p_kind in ('store', 'brand') then
    v_accts := array(select id from public.store_brand_accounts
                      where (p_kind = 'store' and store_id = p_id) or (p_kind = 'brand' and brand_id = p_id));
    delete from public.discount_rules where store_brand_account_id = any(v_accts) or (p_kind = 'brand' and brand_id = p_id);
    delete from public.rebate_rules where store_brand_account_id = any(v_accts) or (p_kind = 'brand' and brand_id = p_id);
    delete from public.store_brand_accounts where id = any(v_accts);
    if p_kind = 'store' then
      delete from public.store_payout_terms where store_id = p_id;
      delete from public.store_rebate_share_terms where store_id = p_id;
      delete from public.user_store_access where store_id = p_id;
      delete from public.stores where id = p_id;
    else
      delete from public.frames where brand_id = p_id;
      delete from public.brands where id = p_id;
    end if;
  else
    update public.brands set manufacturer_id = null where manufacturer_id = p_id;
    delete from public.manufacturers where id = p_id;
  end if;
exception when foreign_key_violation then
  raise exception 'Something else still uses this, so it can''t be deleted. Mark it inactive instead.';
end $$;

revoke execute on function public.ov_set_active(text, uuid[], boolean), public.ov_set_brand_manufacturer(uuid[], uuid),
  public.ov_refuse_inactive_order(), public.ov_refuse_inactive_line(), public.ov_inactive_frames(text[]),
  public.ov_record_delete_preview(text, uuid), public.ov_record_delete(text, uuid, text) from anon, public;
grant execute on function public.ov_set_active(text, uuid[], boolean), public.ov_set_brand_manufacturer(uuid[], uuid),
  public.ov_inactive_frames(text[]), public.ov_record_delete_preview(text, uuid),
  public.ov_record_delete(text, uuid, text) to authenticated;
