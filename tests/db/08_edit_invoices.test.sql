-- Editing issued invoices, no sales tax, and the to-invoice list (owner, 28 Dec 2026). Uses the fixture from 03.
begin;
do $$
declare
  fx jsonb := test.flow_fixture(); cpo uuid; bpo uuid; l1 uuid; l2 uuid; rec uuid; inv uuid; i1 uuid; i2 uuid; cn uuid;
  t record; pl public.profit_lines; i public.customer_invoices; pay uuid; payout uuid;
begin
  cpo := test.flow_import(fx, 'EDIT-1');
  select id into bpo from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand')::uuid;
  perform public.ov_submit_brand_po(bpo, '2026-12-22');
  select bl.id into l1 from public.brand_po_lines bl join public.frames f on f.id = bl.frame_id where bl.brand_po_id = bpo and f.model = 'Peahi';
  select bl.id into l2 from public.brand_po_lines bl join public.frames f on f.id = bl.frame_id where bl.brand_po_id = bpo and f.model = 'Red Sands';
  rec := public.ov_receive_and_ship(bpo, '2026-12-28', 'MJ-1', null, null, null, null, jsonb_build_array(
    jsonb_build_object('brand_po_line_id', l1, 'quantity', 4, 'list_cost', '100.00'),
    jsonb_build_object('brand_po_line_id', l2, 'quantity', 2, 'list_cost', '69.57')));

  select * into t from public.v_to_invoice where id = rec;
  perform test.eq('to invoice: 6 frames', t.quantity, 6::bigint);
  inv := public.ov_create_invoice(rec, '2026-12-28', 10, null);
  select * into i from public.customer_invoices where id = inv;
  perform test.eq('to invoice: the amount shown is what the invoice came to', t.amount::numeric, i.subtotal);
  perform test.eq('no sales tax for a customer in NY', i.tax_amount, 0.00::numeric);
  perform test.ok('new invoices get a plain number', (select invoice_number ~ '^[0-9]+$' from public.customer_invoices where id = inv));
  perform test.ok('an invoiced shipment leaves the list', not exists (select 1 from public.v_to_invoice where id = rec));

  select il.id into i1 from public.customer_invoice_lines il join public.receiving_lines rl on rl.id = il.receiving_line_id where rl.brand_po_line_id = l1 and il.invoice_id = inv;
  select il.id into i2 from public.customer_invoice_lines il join public.receiving_lines rl on rl.id = il.receiving_line_id where rl.brand_po_line_id = l2 and il.invoice_id = inv;
  perform public.ov_update_invoice(inv, '2026-12-20', '2027-01-19', 5, ' Thanks ',
    jsonb_build_array(jsonb_build_object('invoice_line_id', i1, 'unit_price', '90.00')));
  select * into i from public.customer_invoices where id = inv;
  perform test.eq('dates changed', i.due_date - i.invoice_date, 30);
  perform test.eq('notes trimmed', i.notes, 'Thanks');
  perform test.eq('total = 4 x $90 + 2 x $62.09 + $5 shipping', i.total, 489.18::numeric);
  select * into pl from public.profit_lines where invoice_line_id = i1;
  perform test.eq('profit follows: 4 x ($90 - $80)', pl.profit, 40.00::numeric);
  perform test.eq('the store''s half follows', pl.store_payout, 20.00::numeric);
  perform test.eq('owed to the store = cost + half', pl.owed_to_store, 340.00::numeric);
  perform test.eq('profit counts on the new date', (select count(*) from public.profit_lines where invoice_id = inv and entry_date = '2026-12-20'), 2::bigint);
  perform test.eq('the line left out keeps its price', (select unit_price from public.customer_invoice_lines where id = i2), 62.09::numeric);

  perform test.raises('due before invoiced is refused',
    format('select public.ov_update_invoice(%L, %L, %L, 5, null, null)', inv, '2026-12-20', '2026-12-19'), 'before the invoice date');
  perform test.raises('an empty price is refused',
    format('select public.ov_update_invoice(%L, %L, %L, 5, null, %L)', inv, '2026-12-20', '2027-01-19',
      jsonb_build_array(jsonb_build_object('invoice_line_id', i1, 'unit_price', null))), 'dollars and cents');
  perform test.raises('direct changes to an invoice are still refused', format('update public.customer_invoices set due_date = due_date + 1 where id = %L', inv), 'cannot be changed');
  perform test.raises('direct changes to a line are still refused', format('update public.customer_invoice_lines set unit_price = 1 where id = %L', i1), 'cannot be changed');

  pay := public.ov_record_customer_payment((fx->>'customer')::uuid, '2027-01-10', 'ach', i.total, 0, null, null,
    jsonb_build_array(jsonb_build_object('invoice_id', inv, 'amount', i.total::text)));
  perform test.raises('the total can''t go below what was paid',
    format('select public.ov_update_invoice(%L, %L, %L, 5, null, %L)', inv, '2026-12-20', '2027-01-19',
      jsonb_build_array(jsonb_build_object('invoice_line_id', i1, 'unit_price', '85.00'))), 'already paid or credited');
  perform public.ov_update_invoice(inv, '2026-12-20', '2027-01-19', 5, null,
    jsonb_build_array(jsonb_build_object('invoice_line_id', i1, 'unit_price', '91.00')));
  perform test.eq('raising a paid invoice leaves a balance', (select status from public.customer_invoices where id = inv), 'partially_paid'::public.invoice_status);

  payout := public.ov_record_store_payout((fx->>'store')::uuid, '2027-01-11', 'ach', null, null, array[(select id from public.profit_lines where invoice_line_id = i1)]);
  perform test.raises('a price the store was already paid on can''t change',
    format('select public.ov_update_invoice(%L, %L, %L, 5, null, %L)', inv, '2026-12-20', '2027-01-19',
      jsonb_build_array(jsonb_build_object('invoice_line_id', i1, 'unit_price', '95.00'))), 'Delete the store payout first');
  cn := public.ov_create_credit_note(inv, '2027-01-12', 'price_correction', 'x', 0, jsonb_build_array(jsonb_build_object('invoice_line_id', i2, 'amount', '1.00')));
  perform test.raises('a price with a credit note can''t change',
    format('select public.ov_update_invoice(%L, %L, %L, 5, null, %L)', inv, '2026-12-20', '2027-01-19',
      jsonb_build_array(jsonb_build_object('invoice_line_id', i2, 'unit_price', '70.00'))), 'Delete the credit note first');
end $$;
rollback;
