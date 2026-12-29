-- Runs as the API login ("authenticator") with role "authenticated", as Supabase does.
-- Uses the sample order from seed.sql.

-- Store viewer: only its own cost, payout and paid status; never profit, customer prices or names.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  perform test.eq('store viewer sees no customers', (select count(*) from public.customers), 0::bigint);
  perform test.eq('store viewer sees no invoices', (select count(*) from public.customer_invoices), 0::bigint);
  perform test.eq('store viewer sees no invoice lines', (select count(*) from public.customer_invoice_lines), 0::bigint);
  perform test.eq('store viewer sees no profit lines', (select count(*) from public.profit_lines), 0::bigint);
  perform test.eq('store viewer sees no customer POs', (select count(*) from public.customer_pos), 0::bigint);
  perform test.eq('store viewer sees no profit view rows', (select count(*) from public.v_profit_lines), 0::bigint);
  perform test.eq('store viewer sees only its own store', (select array_agg(name) from public.stores), array['My Glasses Guy']);
  perform test.eq('store portal shows its own lines', (select count(*) from public.ov_store_portal_lines()), 3::bigint);
  perform test.eq('store portal: Wayfarer cost and payout',
    (select store_cost || ' / ' || store_payout from public.ov_store_portal_lines() where frame like 'RB2140%'), '192.00 / 11.10');
  perform test.raises('store viewer cannot read the profit summary', 'select * from public.ov_profit_summary()', 'Only the owner');
  perform test.raises('store viewer cannot create orders',
    $q$select public.ov_create_customer_po(gen_random_uuid(), 'X', current_date, null, 'NY', null, '[]')$q$, 'Only the owner');
  perform test.raises('store viewer cannot upload orders',
    $q$select public.ov_import_customer_po(gen_random_uuid(), gen_random_uuid(), 'X', current_date, null, '[]', '[]')$q$, 'Only the owner');
  perform test.eq('store viewer sees no uploaded files', (select count(*) from public.documents), 0::bigint);
  perform test.raises('store viewer cannot preview a delete',
    $q$select public.ov_delete_preview('invoice', gen_random_uuid())$q$, 'Only the owner');
  perform test.raises('store viewer cannot preview deleting a store',
    $q$select public.ov_record_delete_preview('store', gen_random_uuid())$q$, 'Only the owner');
  perform test.eq('store viewer cannot mark its store inactive',
    public.ov_set_active('store', array(select id from public.stores), false), 0);
  perform test.eq('store viewer sees no manufacturers', (select count(*) from public.manufacturers), 0::bigint);
  perform test.raises('store viewer cannot edit stores', $q$insert into public.stores (name) values ('Hack')$q$, 'row-level security');
end $$;
rollback;

-- A new login has no access until given a role.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
do $$
declare v_count integer;
begin
  perform test.eq('pending login sees no stores', (select count(*) from public.stores), 0::bigint);
  perform test.eq('pending login sees its own profile only', (select count(*) from public.profiles), 1::bigint);
  update public.profiles set role = 'owner' where id = auth.uid();
  get diagnostics v_count = row_count;
  perform test.eq('pending login cannot give itself a role', v_count, 0);
end $$;
rollback;

-- Staff: full working access, but cannot change the owner/partner split or write history directly.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare v_count integer;
begin
  perform test.ok('staff can read invoices', (select count(*) from public.customer_invoices) > 0);
  perform test.ok('staff can read the profit summary', (select frames from public.ov_profit_summary()) = 6);
  insert into public.stores (name) values ('Staff Added Store');
  perform test.ok('staff can add a store', exists (select 1 from public.stores where name = 'Staff Added Store'));
  update public.partner_split_terms set owner_pct = 90, partner_pct = 10;
  get diagnostics v_count = row_count;
  perform test.eq('staff cannot change the owner/partner split', v_count, 0);
  perform test.raises('nobody writes profit lines directly',
    $q$insert into public.profit_lines (entry_date) values (current_date)$q$, '');
  perform test.raises('nobody writes the audit history', $q$insert into public.audit_log (table_name, action) values ('x', 'INSERT')$q$, 'permission denied');
  perform test.raises('staff cannot delete records',
    $q$select public.ov_delete_record('invoice', (select id from public.customer_invoices limit 1), '')$q$, 'Only the owner or partner');
  perform test.raises('staff cannot move received items back',
    $q$select public.ov_undo_receiving(array(select id from public.receiving_lines limit 1))$q$, 'Only the owner or partner');
  perform test.eq('staff can mark a customer inactive',
    public.ov_set_active('customer', array(select id from public.customers limit 1), false), 1);
  insert into public.manufacturers (name) values ('Staff Added Maker');
  perform test.raises('staff cannot delete customers, stores or brands',
    $q$select public.ov_record_delete('customer', (select id from public.customers limit 1), '')$q$, 'Only the owner or partner');
  delete from public.customer_pos;
  get diagnostics v_count = row_count;
  perform test.eq('nobody deletes orders directly', v_count, 0);
  perform test.eq('staff cannot read the audit history', (select count(*) from public.audit_log), 0::bigint);
end $$;
rollback;

-- Owner: reads audit history and can change the split.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare v_count integer;
begin
  perform test.ok('owner reads audit history', (select count(*) from public.audit_log) > 0);
  update public.partner_split_terms set note = 'checked';
  get diagnostics v_count = row_count;
  perform test.eq('owner can edit the split terms', v_count, 1);
  perform test.raises('owner reaches the delete rules through the API',
    $q$select public.ov_delete_record('invoice', (select id from public.customer_invoices limit 1), '')$q$, '');
end $$;
rollback;
