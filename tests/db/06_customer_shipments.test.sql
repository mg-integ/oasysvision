-- Shipments made from invoices (owner, 25 Dec 2026). Uses the made-up fixture from 03. Each block is rolled back.

create or replace function test.ship_invoice(fx jsonb, p_po text) returns uuid language plpgsql as $$
declare cpo uuid := test.flow_import(fx, p_po); bpo uuid; l uuid;
begin
  select id into bpo from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand')::uuid;
  select bl.id into l from public.brand_po_lines bl join public.frames f on f.id = bl.frame_id where bl.brand_po_id = bpo and f.model = 'Peahi';
  return public.ov_create_invoice(
    public.ov_receive_and_ship(bpo, '2026-12-28', 'B-' || p_po, null, null, null, null,
      jsonb_build_array(jsonb_build_object('brand_po_line_id', l, 'quantity', 4, 'list_cost', '100.00'))), '2026-12-28', 0, null);
end $$;

begin;
do $$
declare
  fx jsonb := test.flow_fixture(); a uuid; b uuid; c uuid; other uuid; s uuid; s2 uuid; v record;
begin
  a := test.ship_invoice(fx, 'SHP-1');
  b := test.ship_invoice(fx, 'SHP-2');
  c := test.ship_invoice(fx, 'SHP-3');
  select id into other from public.customer_invoices where customer_id <> (fx->>'customer')::uuid limit 1;

  perform test.eq('new invoices are ready to ship', (select count(*) from public.v_invoices_to_ship where id in (a, b, c)), 3::bigint);
  perform test.raises('a shipment needs an invoice', $q$select public.ov_create_customer_shipment('{}', '2026-12-29', 'UPS', null, null)$q$, 'at least one invoice');
  perform test.raises('and a method', format('select public.ov_create_customer_shipment(array[%L]::uuid[], %L, %L, null, null)', a, '2026-12-29', ' '), 'shipping method');
  perform test.raises('two customers cannot share a shipment',
    format('select public.ov_create_customer_shipment(array[%L, %L]::uuid[], %L, %L, null, null)', a, other, '2026-12-29', 'UPS'), 'same customer');

  s := public.ov_create_customer_shipment(array[a, b, a], '2026-12-29', 'UPS Ground', ' 1Z999 ', '');
  select * into v from public.v_customer_shipments where id = s;
  perform test.eq('two invoices on one shipment', jsonb_array_length(v.invoices), 2);
  perform test.eq('with every frame counted', v.quantity, 8::numeric);
  perform test.eq('tracking number trimmed', v.tracking_number, '1Z999');
  perform test.ok('numbered', v.shipment_number like 'OV-SHP-%');
  perform test.eq('only the third invoice is left to ship', (select array_agg(id) from public.v_invoices_to_ship where id in (a, b, c)), array[c]);
  perform test.raises('an invoice ships once',
    format('select public.ov_create_customer_shipment(array[%L, %L]::uuid[], %L, %L, null, null)', b, c, '2026-12-29', 'UPS'), 'Already on a shipment');

  delete from public.shipping_methods where name = 'UPS Ground';
  perform test.eq('deleting a method leaves past shipments alone', (select shipping_method from public.customer_shipments where id = s), 'UPS Ground');

  perform test.del('invoice', a);
  perform test.eq('deleting one invoice takes it off the shipment', (select jsonb_array_length(invoices) from public.v_customer_shipments where id = s), 1);
  perform test.del('customer_po', (select customer_po_id from public.customer_invoices where id = b));
  perform test.ok('deleting the last one removes the shipment', not exists (select 1 from public.customer_shipments where id = s));

  s2 := public.ov_create_customer_shipment(array[c], '2026-12-29', 'Hand delivery', null, null);
  perform public.ov_delete_customer_shipment(s2);
  perform test.ok('deleting a shipment keeps the invoice, ready to ship again', exists (select 1 from public.v_invoices_to_ship where id = c));
  perform test.raises('deleting it twice says so', format('select public.ov_delete_customer_shipment(%L)', s2), 'already gone');
end $$;
rollback;
