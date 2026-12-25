-- Who can do what with shipments. Runs as the API login, as Supabase does; uses the sample order from seed.sql.

-- Staff make and correct shipments and keep the list of methods; only the owner or partner deletes a shipment.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare s uuid; inv uuid := (select id from public.v_invoices_to_ship limit 1); n integer;
begin
  insert into public.shipping_methods (name) values ('DHL');
  perform test.raises('a method is listed once', $q$insert into public.shipping_methods (name) values ('dhl')$q$, 'duplicate key');
  delete from public.shipping_methods where name = 'DHL';
  get diagnostics n = row_count;
  perform test.eq('staff can delete a method', n, 1);
  s := public.ov_create_customer_shipment(array[inv], '2026-12-29', 'FedEx Ground', null, null);
  update public.customer_shipments set tracking_number = '7700' where id = s;
  perform test.eq('tracking can be added later', (select tracking_number from public.v_customer_shipments where id = s), '7700');
  perform test.raises('the shipment number cannot be changed', format('update public.customer_shipments set shipment_number = %L where id = %L', 'X', s), 'permission denied');
  perform test.raises('shipments are made only through the rules',
    $q$insert into public.customer_shipments (shipment_number, shipped_on, shipping_method) values ('X', current_date, 'UPS')$q$, 'permission denied');
  perform test.raises('staff cannot delete a shipment', format('select public.ov_delete_customer_shipment(%L)', s), 'Only the owner or partner');
end $$;
rollback;

-- Store viewers see none of it.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  perform test.eq('store viewer sees no invoices to ship', (select count(*) from public.v_invoices_to_ship), 0::bigint);
  perform test.eq('store viewer sees no shipping methods', (select count(*) from public.shipping_methods), 0::bigint);
  perform test.raises('store viewer cannot create a shipment',
    $q$select public.ov_create_customer_shipment(array[gen_random_uuid()], current_date, 'UPS', null, null)$q$, 'Only the owner');
  perform test.raises('store viewer cannot add a method', $q$insert into public.shipping_methods (name) values ('X')$q$, 'row-level security');
end $$;
rollback;
