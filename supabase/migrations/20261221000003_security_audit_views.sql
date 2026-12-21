-- Oasys Vision stage 1: logins, row-level security, audit history and read views.

-- ---------------------------------------------------------------------------
-- New logins get a profile with no access until the owner or partner gives them a role.
-- ---------------------------------------------------------------------------
create or replace function public.ov_handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.email), 'pending')
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.ov_handle_new_user();

-- ---------------------------------------------------------------------------
-- Audit: every insert, update and delete, who and when. Written only by this trigger.
-- ---------------------------------------------------------------------------
create or replace function public.ov_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (table_name, row_id, action, old_data, new_data, changed_by)
  values (tg_table_name,
          case when tg_op = 'DELETE' then old.id else new.id end,
          tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          auth.uid());
  return null;
end $$;

do $$
declare t text;
begin
  for t in
    select table_name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE'
       and table_name not in ('audit_log', 'number_sequences')
  loop
    execute format('create trigger audit after insert or update or delete on public.%I
                    for each row execute function public.ov_audit()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Row-level security on every table.
--   Owner, partner, staff: read everything.
--   Reference data (stores, brands, frames, rules, customers, terms): internal users add and edit;
--     owner and partner alone change the owner/partner split, company settings and roles.
--   Orders, receiving, invoices, profit and payments: written only through the ov_* functions,
--     which check the caller and keep the money rules in one place.
--   Store viewers: no table access except their own store row; their view of costs and payouts
--     comes only from ov_store_portal_lines() (screens in stage 3).
--   Audit history: owner and partner can read; nobody can write directly.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  for t in select table_name from information_schema.tables
            where table_schema = 'public' and table_type = 'BASE TABLE'
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;

  -- internal read on everything except profiles, audit_log and number_sequences (handled below)
  for t in select table_name from information_schema.tables
            where table_schema = 'public' and table_type = 'BASE TABLE'
              and table_name not in ('profiles', 'audit_log', 'number_sequences')
  loop
    execute format('create policy internal_read on public.%I for select to authenticated using (public.ov_is_internal())', t);
  end loop;

  -- internal write on reference data
  foreach t in array array['stores', 'brands', 'store_brand_accounts', 'store_payout_terms',
                           'store_rebate_share_terms', 'frames', 'discount_rules', 'customers',
                           'customer_markup_terms', 'sales_tax_rates', 'rebate_rules', 'rebate_entries']
  loop
    execute format('create policy internal_insert on public.%I for insert to authenticated with check (public.ov_is_internal())', t);
    execute format('create policy internal_update on public.%I for update to authenticated using (public.ov_is_internal()) with check (public.ov_is_internal())', t);
  end loop;

  -- owner/partner only
  foreach t in array array['partner_split_terms', 'company_settings', 'user_store_access']
  loop
    execute format('create policy admin_insert on public.%I for insert to authenticated with check (public.ov_is_admin())', t);
    execute format('create policy admin_update on public.%I for update to authenticated using (public.ov_is_admin()) with check (public.ov_is_admin())', t);
    execute format('create policy admin_delete on public.%I for delete to authenticated using (public.ov_is_admin())', t);
  end loop;
end $$;

-- Customer POs: notes and ship-to address can be edited; terms are locked by trigger.
create policy internal_update on public.customer_pos for update to authenticated
  using (public.ov_is_internal()) with check (public.ov_is_internal());
-- Brand POs: the store's PO number and notes can be edited.
create policy internal_update on public.brand_pos for update to authenticated
  using (public.ov_is_internal()) with check (public.ov_is_internal());
-- Shipments: tracking can be corrected.
create policy internal_update on public.shipments for update to authenticated
  using (public.ov_is_internal()) with check (public.ov_is_internal());

-- Profiles: everyone reads their own; owner and partner read all and set roles.
create policy own_profile on public.profiles for select to authenticated using (id = auth.uid() or public.ov_is_internal());
create policy admin_update on public.profiles for update to authenticated
  using (public.ov_is_admin()) with check (public.ov_is_admin());

-- Store viewers see only their own store's row.
create policy store_viewer_own_store on public.stores for select to authenticated
  using (id in (select store_id from public.user_store_access where user_id = auth.uid()));
create policy store_viewer_own_access on public.user_store_access for select to authenticated
  using (user_id = auth.uid());

-- Audit history: owner and partner read.
create policy admin_read on public.audit_log for select to authenticated using (public.ov_is_admin());

-- Grants (Supabase grants these by default; repeated here so the rules are explicit).
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.audit_log, public.number_sequences from authenticated;
grant select on public.audit_log to authenticated;
revoke all on all tables in schema public from anon;
grant execute on all functions in schema public to authenticated;
revoke execute on all functions in schema public from anon, public;
-- Internal-only helpers that must not be called directly through the API.
revoke execute on function public.ov_next_number(text), public.ov_refresh_brand_po_status(uuid),
  public.ov_refresh_invoice_status(uuid) from authenticated;

-- ---------------------------------------------------------------------------
-- Store portal: a store's own cost, payout and whether it was paid. Never profit, customer prices or
-- customer names. Screens arrive in stage 3.
-- ---------------------------------------------------------------------------
create or replace function public.ov_store_portal_lines()
returns table (
  store_name text, entry_date date, brand text, frame text, quantity integer,
  store_cost text, store_payout text, owed_to_store text, paid boolean, paid_on date)
language sql stable security definer set search_path = public as $$
  select s.name, pl.entry_date, b.name, concat_ws(' ', f.model, f.color, f.size), pl.quantity,
         pl.store_cost::text, pl.store_payout::text, pl.owed_to_store::text,
         spa.id is not null, sp.paid_on
    from public.profit_lines pl
    join public.stores s on s.id = pl.store_id
    join public.brands b on b.id = pl.brand_id
    join public.frames f on f.id = pl.frame_id
    left join public.store_payout_allocations spa on spa.profit_line_id = pl.id
    left join public.store_payouts sp on sp.id = spa.store_payout_id
   where pl.store_id in (select store_id from public.user_store_access where user_id = auth.uid())
   order by pl.entry_date desc
$$;

-- ---------------------------------------------------------------------------
-- Read views for the screens. security_invoker keeps row-level security in force.
-- Money columns are text so the app never handles floating point.
-- ---------------------------------------------------------------------------
create view public.v_brand_po_lines with (security_invoker = true) as
select l.id, l.brand_po_id, l.customer_po_line_id, l.frame_id,
       concat_ws(' ', f.model, f.color, f.size) as frame, f.upc,
       l.qty_ordered, l.qty_received, l.qty_closed,
       l.qty_ordered - l.qty_received - l.qty_closed as qty_back_ordered,
       l.list_cost::text as list_cost, l.rule_discounts, l.discount_overridden,
       l.override_discount_pct::text as override_discount_pct, l.override_note,
       l.effective_discount_pct::text as effective_discount_pct, l.net_unit_cost::text as net_unit_cost,
       round(l.net_unit_cost * l.qty_ordered, 2)::text as line_cost
  from public.brand_po_lines l join public.frames f on f.id = l.frame_id;

create view public.v_brand_pos with (security_invoker = true) as
select bp.id, bp.our_po_number, bp.store_po_number, bp.po_date, bp.status, bp.notes,
       bp.customer_po_id, cp.po_number as customer_po_number, c.company_name as customer,
       bp.store_id, s.name as store, bp.brand_id, b.name as brand, a.account_number,
       coalesce(sum(l.qty_ordered), 0) as qty_ordered, coalesce(sum(l.qty_received), 0) as qty_received,
       coalesce(sum(l.qty_ordered - l.qty_received - l.qty_closed), 0) as qty_back_ordered,
       round(coalesce(sum(l.net_unit_cost * l.qty_ordered), 0), 2)::text as store_cost,
       bool_or(l.discount_overridden) as has_override
  from public.brand_pos bp
  join public.customer_pos cp on cp.id = bp.customer_po_id
  join public.customers c on c.id = cp.customer_id
  join public.stores s on s.id = bp.store_id
  join public.brands b on b.id = bp.brand_id
  join public.store_brand_accounts a on a.id = bp.store_brand_account_id
  left join public.brand_po_lines l on l.brand_po_id = bp.id
 group by bp.id, cp.po_number, c.company_name, s.name, b.name, a.account_number;

create view public.v_back_orders with (security_invoker = true) as
select l.id as brand_po_line_id, bp.id as brand_po_id, bp.our_po_number, bp.store_po_number, bp.po_date,
       current_date - bp.po_date as age_days,
       b.name as brand, s.name as store, a.account_number,
       cp.id as customer_po_id, cp.po_number as customer_po_number, c.company_name as customer,
       concat_ws(' ', f.model, f.color, f.size) as frame, f.upc,
       l.qty_ordered, l.qty_received, l.qty_closed,
       l.qty_ordered - l.qty_received - l.qty_closed as qty_open
  from public.brand_po_lines l
  join public.brand_pos bp on bp.id = l.brand_po_id
  join public.brands b on b.id = bp.brand_id
  join public.stores s on s.id = bp.store_id
  join public.store_brand_accounts a on a.id = bp.store_brand_account_id
  join public.customer_pos cp on cp.id = bp.customer_po_id
  join public.customers c on c.id = cp.customer_id
  join public.frames f on f.id = l.frame_id
 where l.qty_ordered - l.qty_received - l.qty_closed > 0;

create view public.v_receivings with (security_invoker = true) as
select r.id, r.brand_po_id, bp.our_po_number, r.received_on, r.brand_invoice_number,
       r.brand_invoice_shipping::text as brand_invoice_shipping, r.brand_invoice_tax::text as brand_invoice_tax,
       r.notes, (select coalesce(sum(quantity), 0) from public.receiving_lines where receiving_id = r.id) as quantity,
       sh.id as shipment_id, sh.shipped_on, sh.carrier, sh.tracking_number,
       i.id as invoice_id, i.invoice_number,
       cp.id as customer_po_id, cp.po_number as customer_po_number, c.company_name as customer,
       s.name as store, b.name as brand
  from public.receivings r
  join public.brand_pos bp on bp.id = r.brand_po_id
  join public.customer_pos cp on cp.id = bp.customer_po_id
  join public.customers c on c.id = cp.customer_id
  join public.stores s on s.id = bp.store_id
  join public.brands b on b.id = bp.brand_id
  left join public.shipments sh on sh.receiving_id = r.id
  left join public.customer_invoices i on i.receiving_id = r.id;

create view public.v_invoices with (security_invoker = true) as
select i.id, i.invoice_number, i.invoice_date, i.due_date, i.status, i.customer_id, c.company_name as customer,
       i.customer_po_id, cp.po_number as customer_po_number, i.receiving_id,
       i.subtotal::text as subtotal, i.shipping_amount::text as shipping_amount,
       i.tax_rate_pct::text as tax_rate_pct, i.tax_amount::text as tax_amount, i.total::text as total,
       coalesce((select sum(amount) from public.customer_payment_allocations where invoice_id = i.id), 0)::text as paid,
       coalesce((select sum(total) from public.credit_notes where invoice_id = i.id), 0)::text as credited,
       public.ov_invoice_balance(i.id)::text as balance,
       greatest(0, current_date - i.due_date) as days_overdue,
       case when public.ov_invoice_balance(i.id) <= 0 then 'paid'
            when current_date <= i.due_date then 'current'
            when current_date - i.due_date <= 30 then '1-30'
            when current_date - i.due_date <= 60 then '31-60'
            when current_date - i.due_date <= 90 then '61-90'
            else '90+' end as aging_bucket
  from public.customer_invoices i
  join public.customers c on c.id = i.customer_id
  join public.customer_pos cp on cp.id = i.customer_po_id;

create view public.v_invoice_lines with (security_invoker = true) as
select l.id, l.invoice_id, l.line_no, l.description, l.upc, l.quantity, l.unit_price::text as unit_price,
       l.line_subtotal::text as line_subtotal, l.tax_rate_pct::text as tax_rate_pct,
       l.tax_amount::text as tax_amount, l.line_total::text as line_total,
       l.quantity - coalesce((select sum(quantity) from public.credit_note_lines c where c.invoice_line_id = l.id), 0)
         as qty_returnable,
       (l.line_subtotal - coalesce((select sum(amount) from public.credit_note_lines c where c.invoice_line_id = l.id), 0))::text
         as creditable_amount
  from public.customer_invoice_lines l;

create view public.v_profit_lines with (security_invoker = true) as
select pl.id, pl.entry_date, pl.invoice_id, i.invoice_number, pl.credit_note_line_id is not null as is_credit,
       cn.credit_number, pl.customer_id, c.company_name as customer, pl.customer_po_id, cp.po_number as customer_po_number,
       pl.brand_po_id, bp.our_po_number, pl.store_id, s.name as store, pl.brand_id, b.name as brand,
       concat_ws(' ', f.model, f.color, f.size) as frame, pl.quantity,
       pl.revenue::text as revenue, pl.store_cost::text as store_cost, pl.profit::text as profit,
       pl.payout_method, pl.payout_rate_pct::text as payout_rate_pct, pl.payout_flat_amount::text as payout_flat_amount,
       pl.store_payout::text as store_payout, pl.oasys_share::text as oasys_share,
       pl.owner_pct::text as owner_pct, pl.partner_pct::text as partner_pct,
       pl.owner_share::text as owner_share, pl.partner_share::text as partner_share,
       pl.owed_to_store::text as owed_to_store, pl.loss_flag,
       i.status as invoice_status, spa.id is not null as store_paid, sp.paid_on as store_paid_on
  from public.profit_lines pl
  join public.customer_invoices i on i.id = pl.invoice_id
  left join public.credit_note_lines cnl on cnl.id = pl.credit_note_line_id
  left join public.credit_notes cn on cn.id = cnl.credit_note_id
  join public.customers c on c.id = pl.customer_id
  join public.customer_pos cp on cp.id = pl.customer_po_id
  join public.brand_pos bp on bp.id = pl.brand_po_id
  join public.stores s on s.id = pl.store_id
  join public.brands b on b.id = pl.brand_id
  join public.frames f on f.id = pl.frame_id
  left join public.store_payout_allocations spa on spa.profit_line_id = pl.id
  left join public.store_payouts sp on sp.id = spa.store_payout_id;

-- What we owe each store: lines whose invoice is paid fall due (stage 1 assumption); credits net off.
create view public.v_store_balances with (security_invoker = true) as
select s.id as store_id, s.name as store,
       coalesce(sum(pl.owed_to_store) filter (where spa.id is null and i.status = 'paid'), 0)::text as due_now,
       coalesce(sum(pl.owed_to_store) filter (where spa.id is null and i.status <> 'paid'), 0)::text as not_yet_due,
       coalesce(sum(pl.owed_to_store) filter (where spa.id is not null), 0)::text as paid_to_date
  from public.stores s
  left join public.profit_lines pl on pl.store_id = s.id
  left join public.customer_invoices i on i.id = pl.invoice_id
  left join public.store_payout_allocations spa on spa.profit_line_id = pl.id
 group by s.id, s.name;

grant select on all tables in schema public to authenticated;
revoke all on public.number_sequences from authenticated;

-- Unpaid invoices by customer and age (not yet due, 1-30, 31-60, 61-90, 90+ days late), plus totals.
create or replace function public.ov_aging_summary()
returns table (customer_id uuid, customer text, bucket text, balance text)
language sql stable security invoker set search_path = public as $$
  with open as (
    select customer_id, customer, aging_bucket, balance::numeric as bal
      from public.v_invoices where aging_bucket <> 'paid'
  )
  select customer_id, customer, aging_bucket, sum(bal)::text from open group by customer_id, customer, aging_bucket
  union all
  select null, 'Total', aging_bucket, sum(bal)::text from open group by aging_bucket
$$;
grant execute on function public.ov_aging_summary() to authenticated;
