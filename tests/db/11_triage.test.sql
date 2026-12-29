-- Items a brand invoiced that are not on the PO (owner, 28 Dec 2026). Uses the fixture from 03. Rolled back.
create or replace function test.triage(p_num text, p_model text) returns uuid language sql as $$
  select id from public.v_triage_lines where brand_invoice_number = p_num and description = p_model order by created_at, quantity limit 1
$$;

begin;
do $$
declare
  fx jsonb := test.flow_fixture(); cpo uuid; bpo uuid; peahi uuid; r record; bill uuid; ex uuid; ex2 uuid; recs uuid[]; inv uuid; c2 uuid;
  billj jsonb := '{"invoice_date": "2026-12-28", "terms": "Net 30", "due_dates": ["2027-01-27"]}';
begin
  cpo := test.flow_import(fx, 'T-1');
  select id into bpo from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand')::uuid;
  select l.id into peahi from public.brand_po_lines l join public.frames f on f.id = l.frame_id where l.brand_po_id = bpo and f.model = 'Peahi';
  insert into public.frames (brand_id, model, color, upc) values ((fx->>'brand')::uuid, 'Known', 'Blue', '0555555555555');

  select * into r from public.ov_receive_with_triage(bpo, null, '2026-12-28', 'TR-INV', null, null, null, null,
    jsonb_build_array(jsonb_build_object('brand_po_line_id', peahi, 'quantity', 2, 'list_cost', '100')), billj,
    '[{"code": "555555555555", "quantity": 1, "list_cost": "50"},
      {"code": "ZX9-1", "codes": ["ZX9-1"], "description": "Mystery frame", "quantity": 3, "list_cost": "100", "net_amount": "230.00"}]');
  perform test.ok('the PO item is received', r.receiving_id is not null);
  perform test.ok('and the rest goes to a numbered Triage PO', r.triage_number like 'OV-TR-%');
  ex := test.triage('TR-INV', 'Known Blue'); ex2 := test.triage('TR-INV', 'Mystery frame');
  perform test.ok('a UPC we know gets its name, one we don''t gets the invoice''s', ex is not null and ex2 is not null);
  select brand_bill_id into bill from public.receivings where id = r.receiving_id;
  perform test.eq('the brand''s bill covers all of it: 160 + 40 + 230', test.bill_dues(bill), '2027-01-27 430.00');
  perform test.eq('the PO itself is unchanged', (select sum(qty_ordered) from public.brand_po_lines where brand_po_id = bpo), 15::bigint);

  perform test.raises('billing needs a customer', format('select public.ov_bill_triage(array[%L]::uuid[], null, null)', ex2), 'Choose who to bill for: Mystery');
  insert into public.customers (company_name, ship_to_state) values ('Test Other', 'NJ') returning id into c2;
  perform public.ov_split_triage_line(ex2, 1);
  perform test.eq('a split shares the net amount', (select string_agg(quantity || ' ' || net_amount, ', ' order by quantity) from public.triage_lines
    where description = 'Mystery frame'), '1 76.67, 2 153.33');
  perform public.ov_save_triage_lines((select jsonb_agg(jsonb_build_object('id', id, 'description', case when quantity = 2 then 'Wailea' else 'Wailea 2' end,
    'quantity', quantity, 'list_cost', list_cost, 'net_amount', net_amount, 'label', 'Extra', 'customer_id', case when quantity = 2 then fx->>'customer' else c2::text end))
    from public.triage_lines where description = 'Mystery frame'));
  recs := public.ov_bill_triage(array(select id from public.triage_lines where label = 'Extra'), null, '2026-12-29');
  perform test.eq('two customers, two shipments ready to invoice', (select count(*) from public.v_to_invoice where id = any(recs)), 2::bigint);
  perform test.eq('on customer POs numbered after the Triage PO', (select count(*) from public.customer_pos where po_number = r.triage_number), 2::bigint);
  perform test.eq('the bill stays the same', test.bill_dues(bill), '2027-01-27 430.00');
  perform test.eq('the original PO is still 13 open', (select qty_back_ordered from public.v_brand_pos where id = bpo), 13::bigint);

  select receiving_id into r.receiving_id from public.v_triage_lines where description = 'Wailea';
  inv := public.ov_create_invoice(r.receiving_id, '2026-12-29', 0, null);
  perform test.eq('it bills like any frame: 2 x $89.25', (select total from public.customer_invoices where id = inv), 178.50);
  perform test.eq('at what the brand charged us', (select store_cost from public.profit_lines where invoice_id = inv), 153.33);
  perform test.raises('an invoiced item can''t go back', format('select public.ov_unbill_triage(array[%L]::uuid[])', test.triage('TR-INV', 'Wailea')), 'Already on invoice');

  perform public.ov_unbill_triage(array[test.triage('TR-INV', 'Wailea 2')]);
  perform test.eq('one not invoiced yet can, and is open again', (select status from public.v_triage_lines where description = 'Wailea 2'), 'open');
  perform test.ok('its customer PO is gone', not exists (select 1 from public.customer_pos where customer_id = c2));
  perform test.eq('the bill still stays the same', test.bill_dues(bill), '2027-01-27 430.00');

  perform public.ov_save_triage_lines(jsonb_build_array(jsonb_build_object('id', ex, 'description', 'Known Blue', 'upc', '555555555555', 'quantity', 1, 'list_cost', '50', 'customer_id', fx->>'customer')));
  recs := public.ov_bill_triage(array[ex], 't-1', null);
  perform test.eq('with an existing PO number the item joins that customer PO', (select customer_po_id from public.v_triage_lines where id = ex), cpo);
  perform test.eq('and the known frame is reused', (select count(*) from public.frames where public.ov_normalize_upc(upc) = '555555555555'), 1::bigint);
  perform public.ov_unbill_triage(array[ex]);
  perform test.ok('taking it back leaves that customer PO', exists (select 1 from public.brand_pos where customer_po_id = cpo and id = bpo));

  perform public.ov_close_triage_lines(array[ex], true);
  perform test.raises('a closed item isn''t billed', format('select public.ov_bill_triage(array[%L]::uuid[], null, null)', ex), 'no longer open');
  perform public.ov_close_triage_lines(array[ex], false);
  perform public.ov_delete_triage_lines(array[ex]);
  perform test.eq('deleting one takes it off the bill', test.bill_dues(bill), '2027-01-27 390.00');
end $$;
rollback;

-- Nothing on a PO: only extras, with a file. Deleting the last one takes the bill and the file along.
begin;
do $$
declare fx jsonb := test.flow_fixture(); doc uuid; r record; ids uuid[]; cpo uuid; bpo uuid; line uuid;
begin
  insert into public.documents (kind, file_name, size_bytes, data) values ('brand_invoice', 'x.pdf', 1, 'x') returning id into doc;
  perform test.raises('it must say whose invoice it is', format('select public.ov_receive_with_triage(null, null, %L, null, %L, null, null, null, null, %L, %L)',
    '2026-12-28', doc, '{"invoice_date": "2026-12-28"}', '[{"code": "A1", "quantity": 1}]'), 'Choose the store and brand');
  select * into r from public.ov_receive_with_triage(null, (fx->>'acct')::uuid, '2026-12-28', null, doc, null, null, null, null,
    '{"invoice_date": "2026-12-28", "due_dates": ["2027-01-27"], "total": "90.00"}', '[{"code": "A1", "quantity": 1}]');
  perform test.eq('an invoice for no PO at all gets its bill', (select sum(d.amount) from public.brand_bill_dues d join public.brand_bills b on b.id = d.brand_bill_id
    where b.store_id = (fx->>'store')::uuid), 90.00);
  ids := array(select id from public.v_triage_lines where triage_number = r.triage_number);
  perform test.raises('an item without a price can''t be billed',
    format('select public.ov_save_triage_lines(%L); select public.ov_bill_triage(%L, null, null)',
      jsonb_build_array(jsonb_build_object('id', ids[1], 'description', 'A1', 'quantity', 1, 'customer_id', fx->>'customer')), ids), 'Enter the brand invoice price for: A1');
  perform public.ov_delete_triage_lines(ids);
  perform test.ok('deleted: bill and file are gone', not exists (select 1 from public.documents where id = doc)
    and not exists (select 1 from public.brand_bills where store_id = (fx->>'store')::uuid));

  -- A shipment and a Triage PO from one file: deleting the shipment keeps the file and the bill for the Triage PO.
  insert into public.documents (kind, file_name, size_bytes, data) values ('brand_invoice', 'y.pdf', 1, 'x') returning id into doc;
  cpo := test.flow_import(fx, 'T-2');
  select l.id, l.brand_po_id into line, bpo from public.brand_po_lines l join public.brand_pos p on p.id = l.brand_po_id join public.frames f on f.id = l.frame_id
   where p.customer_po_id = cpo and f.model = 'Peahi';
  select * into r from public.ov_receive_with_triage(bpo, null, '2026-12-28', null, doc, null, null, null,
    jsonb_build_array(jsonb_build_object('brand_po_line_id', line, 'quantity', 1, 'list_cost', '100')), '{"invoice_date": "2026-12-28"}',
    '[{"code": "A2", "quantity": 1, "list_cost": "10"}]');
  perform public.ov_delete_record('shipment', r.receiving_id, public.ov_delete_preview('shipment', r.receiving_id)->>'token');
  perform test.eq('the bill is now only the triage item', (select b.amount from public.brand_bills b join public.triage_pos t on t.brand_bill_id = b.id
    where t.triage_number = r.triage_number), 8.00);
  perform test.ok('and the file is kept', exists (select 1 from public.documents where id = doc));
  perform public.ov_delete_record('customer_po', cpo, public.ov_delete_preview('customer_po', cpo)->>'token');
  perform test.ok('deleting the PO it came with leaves it in triage', exists (select 1 from public.v_triage_lines where triage_number = r.triage_number and status = 'open'));
end $$;
rollback;
