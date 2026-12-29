-- Deleting records (owner, 25 Dec 2026). Uses the made-up fixture from 03. Each block is rolled back.

create or replace function test.del(p_kind text, p_id uuid) returns void language plpgsql as $$
begin
  perform public.ov_delete_record(p_kind, p_id, public.ov_delete_preview(p_kind, p_id)->>'token');
end $$;

-- An order with a shipped, invoiced, credited and paid brand PO; taken apart one step at a time.
begin;
do $$
declare
  fx jsonb := test.flow_fixture(); cpo uuid; bpo uuid; bpo2 uuid; l uuid; doc uuid; doc2 uuid; rec uuid; inv uuid; cn uuid;
  pay uuid; payout uuid; v jsonb; tok text; n_before bigint;
begin
  insert into public.documents (kind, file_name, size_bytes, data) values ('customer_po', 'po.csv', 1, 'x') returning id into doc;
  insert into public.documents (kind, file_name, size_bytes, data) values ('brand_invoice', 'inv.pdf', 1, 'x') returning id into doc2;
  cpo := test.flow_import(fx, 'DEL-1');
  update public.customer_pos set document_id = doc where id = cpo;
  select id into bpo from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand')::uuid;
  select id into bpo2 from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand2')::uuid;
  perform public.ov_submit_brand_po(bpo, '2026-12-22');
  select bl.id into l from public.brand_po_lines bl join public.frames f on f.id = bl.frame_id where bl.brand_po_id = bpo and f.model = 'Peahi';
  rec := public.ov_receive_and_ship(bpo, '2026-12-28', 'MJ-1', doc2, null, null, null,
    jsonb_build_array(jsonb_build_object('brand_po_line_id', l, 'quantity', 4, 'list_cost', '100.00')));
  perform public.ov_set_line_statuses(bpo, jsonb_build_array(jsonb_build_object('brand_po_line_id', l, 'status', 'discontinued')));
  inv := public.ov_create_invoice(rec, '2026-12-28', 0, null);
  cn := public.ov_create_credit_note(inv, '2026-12-29', 'return', 'one back', 0,
    (select jsonb_agg(jsonb_build_object('invoice_line_id', id, 'quantity', 1)) from public.customer_invoice_lines where invoice_id = inv));
  pay := public.ov_record_customer_payment((fx->>'customer')::uuid, '2027-01-10', 'ach', 100, 0, null, null,
    jsonb_build_array(jsonb_build_object('invoice_id', inv, 'amount', '100')));
  payout := public.ov_record_store_payout((fx->>'store')::uuid, '2027-01-11', 'ach', null, null,
    array(select id from public.profit_lines where invoice_id = inv and invoice_line_id is not null));

  perform test.raises('invoices still cannot be deleted directly', format('delete from public.customer_invoices where id = %L', inv), 'cannot be deleted');
  perform test.raises('shipment lines still cannot be deleted directly', format('delete from public.receiving_lines where receiving_id = %L', rec), 'cannot be changed or deleted');

  v := public.ov_delete_preview('customer_po', cpo);
  perform test.eq('customer PO: both brand POs, the shipment, invoice and credit note go too', jsonb_array_length(v->'removes'), 5);
  perform test.eq('the payment and the payout stand in the way', jsonb_array_length(v->'blockers'), 2);
  perform test.raises('money recorded: customer PO is not deleted', format('select test.del(%L, %L)', 'customer_po', cpo), 'payments or payouts');
  perform test.raises('money recorded: brand PO is not deleted', format('select test.del(%L, %L)', 'brand_po', bpo), 'payments or payouts');
  perform test.raises('money recorded: shipment is not deleted', format('select test.del(%L, %L)', 'shipment', rec), 'payments or payouts');
  perform test.raises('money recorded: invoice is not deleted', format('select test.del(%L, %L)', 'invoice', inv), 'payments or payouts');

  perform test.del('payout', payout);
  perform test.eq('payout deleted: its lines are unpaid again',
    (select count(*) from public.v_profit_lines where invoice_id = inv and store_paid), 0::bigint);
  perform test.eq('invoice was partially paid', (select status from public.customer_invoices where id = inv), 'partially_paid'::public.invoice_status);
  perform test.del('payment', pay);
  perform test.eq('payment deleted: invoice is Issued again', (select status from public.customer_invoices where id = inv), 'issued'::public.invoice_status);

  tok := public.ov_delete_preview('invoice', inv)->>'token';
  perform test.del('credit_note', cn);
  perform test.ok('credit note deleted: full balance is back',
    (select public.ov_invoice_balance(inv) = total from public.customer_invoices where id = inv));
  perform test.eq('and its profit line is gone', (select count(*) from public.profit_lines where invoice_id = inv), 1::bigint);
  perform test.raises('a stale confirmation is refused', format('select public.ov_delete_record(%L, %L, %L)', 'invoice', inv, tok), 'changed since');

  perform test.del('invoice', inv);
  perform test.eq('invoice deleted with its profit', (select count(*) from public.profit_lines where invoice_id = inv), 0::bigint);
  perform test.ok('its shipment is ready to invoice again', (select invoice_id is null from public.v_receivings where id = rec));
  inv := public.ov_create_invoice(rec, '2026-12-30', 0, null);

  perform test.del('shipment', rec);
  perform test.eq('shipment deleted: its 4 frames are open again (6 were discontinued)',
    (select qty_ordered - qty_received - qty_closed from public.brand_po_lines where id = l), 4);
  perform test.eq('the discontinued line needs an answer again', (select line_status from public.brand_po_lines where id = l), 'pending'::public.line_status);
  perform test.eq('brand PO is back to Submitted', (select status from public.brand_pos where id = bpo), 'submitted'::public.brand_po_status);
  perform test.ok('its invoice went with it', not exists (select 1 from public.customer_invoices where id = inv));
  perform test.ok('and the brand invoice file', not exists (select 1 from public.documents where id = doc2));

  perform test.del('brand_po', bpo);
  perform test.eq('brand PO deleted: the customer PO keeps its frames', (select count(*) from public.customer_po_lines where customer_po_id = cpo), 3::bigint);
  perform test.eq('the brand PO can be made again', public.ov_create_missing_brand_pos(cpo), 1);
  perform test.eq('with the same frames', (select sum(qty_ordered) from public.v_brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand')::uuid), 15::numeric);
  perform test.ok('and a new number', not exists (select 1 from public.brand_pos where id = bpo));
  perform test.eq('nothing left to make', public.ov_create_missing_brand_pos(cpo), 0);

  select count(*) into n_before from public.customer_pos;
  perform test.del('customer_po', cpo);
  perform test.eq('customer PO deleted, no others', (select count(*) from public.customer_pos), n_before - 1);
  perform test.ok('its brand POs went', not exists (select 1 from public.brand_pos where customer_po_id = cpo));
  perform test.ok('and its file', not exists (select 1 from public.documents where id = doc));
  perform test.ok('the deleted order stays in the history', exists (select 1 from public.audit_log
    where table_name = 'customer_pos' and action = 'DELETE' and row_id = cpo and old_data->>'po_number' = 'DEL-1'));
  perform test.raises('deleting it twice says so', format('select test.del(%L, %L)', 'customer_po', cpo), 'already gone');
  perform test.raises('the lock is back on afterwards', 'delete from public.customer_invoices', 'cannot be deleted');
  perform test.ok('the same PO number can be uploaded again', test.flow_import(fx, 'DEL-1') is not null);
end $$;
rollback;

-- The seeded sample orders (older typed-in flow) can be deleted too.
begin;
do $$
declare r record;
begin
  for r in select id from public.store_payouts loop perform test.del('payout', r.id); end loop;
  for r in select id from public.customer_payments loop perform test.del('payment', r.id); end loop;
  for r in select id from public.customer_pos loop perform test.del('customer_po', r.id); end loop;
  perform test.eq('no invoices left', (select count(*) from public.customer_invoices), 0::bigint);
  perform test.eq('no profit left', (select count(*) from public.profit_lines), 0::bigint);
  perform test.ok('stores, brands and customers stay', (select count(*) from public.stores) > 0
    and (select count(*) from public.brands) > 0 and (select count(*) from public.customers) > 0);
end $$;
rollback;
