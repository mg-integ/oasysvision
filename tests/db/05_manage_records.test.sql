-- Manufacturers, active / inactive and deleting customers, stores and brands (owner, 25 Dec 2026).
-- Uses the made-up fixture from 03. Rolled back.

create or replace function test.del_record(p_kind text, p_id uuid) returns void language plpgsql as $$
begin
  perform public.ov_record_delete(p_kind, p_id, public.ov_record_delete_preview(p_kind, p_id)->>'token');
end $$;

begin;
do $$
declare
  fx jsonb := test.flow_fixture(); cust uuid := (fx->>'customer')::uuid; st uuid := (fx->>'store')::uuid;
  br uuid := (fx->>'brand')::uuid; br2 uuid := (fx->>'brand2')::uuid; cpo uuid; m uuid; v jsonb; tok text; f uuid;
begin
  cpo := test.flow_import(fx, 'MAN-1');

  -- Inactive
  perform test.eq('several brands change at once', public.ov_set_active('brand', array[br, br2], false), 2);
  perform test.raises('an inactive brand is refused on a new order', format('select test.flow_import(%L, %L)', fx, 'MAN-2'), 'Mark the brand active');
  perform public.ov_set_active('brand', array[br, br2], true);
  perform public.ov_set_active('customer', array[cust], false);
  perform test.raises('an inactive customer is refused', format('select test.flow_import(%L, %L)', fx, 'MAN-2'), 'Mark the customer active');
  perform public.ov_set_active('customer', array[cust], true);
  perform public.ov_set_active('store', array[st], false);
  perform test.raises('an inactive store is refused', format('select test.flow_import(%L, %L)', fx, 'MAN-2'), 'Mark the store active');
  perform public.ov_set_active('store', array[st], true);
  select id into f from public.frames where brand_id = br and upc is not null limit 1;
  perform public.ov_set_active('frame', array[f], false);
  perform test.raises('an inactive frame is refused', format('select test.flow_import(%L, %L)', fx, 'MAN-2'), 'is inactive');
  perform test.eq('and named for the upload message, leading zeros ignored',
    (select count(*) from public.ov_inactive_frames(array(select '00' || upc from public.frames where id = f))), 1::bigint);
  perform public.ov_submit_brand_po((select id from public.brand_pos where customer_po_id = cpo and brand_id = br), '2026-12-22');
  perform test.eq('an order already placed carries on', (select status from public.brand_pos where customer_po_id = cpo and brand_id = br), 'submitted'::public.brand_po_status);
  perform public.ov_set_active('frame', array[f], true);
  perform test.ok('active again: the order goes in', test.flow_import(fx, 'MAN-2') is not null);
  perform test.raises('unknown kinds are refused', format('select public.ov_set_active(%L, %L, true)', 'invoice', array[f]), 'Unknown kind');

  -- Manufacturers
  insert into public.manufacturers (name) values ('Test Maker') returning id into m;
  perform test.eq('a manufacturer is set on several brands', public.ov_set_brand_manufacturer(array[br, br2], m), 2);
  perform test.eq('its delete says how many brands it is on', public.ov_record_delete_preview('manufacturer', m)#>>'{removes,0,count}', '2');
  perform test.del_record('manufacturer', m);
  perform test.eq('manufacturer deleted: its brands stay, without one',
    (select count(*) from public.brands where id in (br, br2) and manufacturer_id is null), 2::bigint);

  -- Deleting
  perform test.eq('a customer with orders: both are named', public.ov_record_delete_preview('customer', cust)->>'use_count', '2');
  perform test.raises('a customer with orders is kept', format('select test.del_record(%L, %L)', 'customer', cust), 'still use this');
  perform test.raises('a store with orders is kept', format('select test.del_record(%L, %L)', 'store', st), 'still use this');
  perform test.raises('a brand with orders is kept', format('select test.del_record(%L, %L)', 'brand', br), 'still use this');
  perform test.del('customer_po', cpo);
  perform test.del('customer_po', (select id from public.customer_pos where customer_id = cust));

  tok := public.ov_record_delete_preview('customer', cust)->>'token';
  insert into public.customer_markup_terms (customer_id, markup_pct, starts_on) values (cust, 5, '2026-01-01');
  perform test.raises('a stale confirmation is refused', format('select public.ov_record_delete(%L, %L, %L)', 'customer', cust, tok), 'changed since');
  perform test.del_record('customer', cust);
  perform test.ok('customer deleted with its markup', not exists (select 1 from public.customers where id = cust)
    and not exists (select 1 from public.customer_markup_terms where customer_id = cust));

  insert into public.discount_rules (brand_id, store_brand_account_id, rule_type, name, discount_pct, starts_on)
    values (br, (fx->>'acct')::uuid, 'store_account', 'Test', 10, '2026-01-01');
  v := public.ov_record_delete_preview('brand', br);
  perform test.ok('a brand names its frames, accounts and rules',
    v->'removes' @> '[{"kind":"account","count":1},{"kind":"discount_rule","count":1}]' and jsonb_array_length(v->'removes') = 3);
  perform test.del_record('brand', br);
  perform test.ok('brand deleted with its frames', not exists (select 1 from public.frames where brand_id = br));
  perform test.del_record('store', st);
  perform test.ok('store deleted with its accounts and shares', not exists (select 1 from public.store_brand_accounts where store_id = st)
    and not exists (select 1 from public.store_payout_terms where store_id = st));
  perform test.ok('the other brand and store stay', exists (select 1 from public.brands where id = br2)
    and exists (select 1 from public.stores where id = (fx->>'store_no_acct')::uuid));
  perform test.ok('deleted records stay in the history', exists (select 1 from public.audit_log
    where table_name = 'customers' and action = 'DELETE' and row_id = cust));
  perform test.raises('deleting it twice says so', format('select test.del_record(%L, %L)', 'store', st), 'already gone');
end $$;
rollback;

-- Payments and payouts hold a record too, and so does anything with no screen yet.
begin;
do $$
declare s uuid; b uuid;
begin
  insert into public.stores (name) values ('Rebate store') returning id into s;
  insert into public.brands (name) values ('Rebate brand') returning id into b;
  insert into public.rebate_entries (brand_id, store_id, period_start, period_end, amount) values (b, s, '2026-01-01', '2026-01-31', 5);
  perform test.raises('a store with a rebate is kept', format('select test.del_record(%L, %L)', 'store', s), 'Mark it inactive instead');
end $$;
rollback;
