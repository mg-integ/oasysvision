-- Confirming a brand PO, receiving without an invoice number, and taking received frames back (owner, 28 Dec
-- 2026). Uses the made-up fixture from 03. Each block is rolled back.

create or replace function test.bpo(p_cpo uuid, p_brand text) returns uuid language sql as $$
  select id from public.brand_pos where customer_po_id = p_cpo and brand_id = p_brand::uuid
$$;
create or replace function test.line(p_bpo uuid, p_model text) returns uuid language sql as $$
  select l.id from public.brand_po_lines l join public.frames f on f.id = l.frame_id where l.brand_po_id = p_bpo and f.model = p_model
$$;
create or replace function test.recv(p_bpo uuid, p_line uuid, p_qty integer, p_number text, p_doc uuid default null)
returns uuid language sql as $$
  select public.ov_receive_and_ship(p_bpo, '2026-12-28', p_number, p_doc, null, null, null,
    jsonb_build_array(jsonb_build_object('brand_po_line_id', p_line, 'quantity', p_qty, 'list_cost', '100')))
$$;

begin;
do $$
declare fx jsonb := test.flow_fixture(); cpo uuid; b uuid; b2 uuid; peahi uuid; red uuid;
begin
  cpo := test.flow_import(fx, 'C-1');
  b := test.bpo(cpo, fx->>'brand'); b2 := test.bpo(cpo, fx->>'brand2');
  peahi := test.line(b, 'Peahi'); red := test.line(b, 'Red Sands');
  perform public.ov_submit_brand_po(b, '2026-12-22');
  perform test.eq('a submitted PO has nothing on back order', (select qty_on_back_order from public.v_brand_pos where id = b), 0::bigint);
  perform test.eq('and is not in the back order list', (select count(*) from public.v_back_orders where brand_po_id = b), 0::bigint);
  perform public.ov_set_line_statuses(b, jsonb_build_array(jsonb_build_object('brand_po_line_id', red, 'status', 'backordered')));
  perform public.ov_confirm_brand_po(b, '2026-12-23');
  perform test.eq('confirming makes the PO Confirmed', (select status::text from public.brand_pos where id = b), 'confirmed');
  perform test.eq('unmarked lines become In stock', (select line_status::text from public.brand_po_lines where id = peahi), 'in_stock');
  perform test.eq('a Backordered line stays Backordered', (select line_status::text from public.brand_po_lines where id = red), 'backordered');
  perform test.eq('only the 5 backordered frames count as back order', (select qty_on_back_order from public.v_brand_pos where id = b), 5::bigint);
  perform test.eq('and only they are listed', (select sum(qty_open) from public.v_back_orders where brand_po_id = b), 5::bigint);
  perform test.raises('cannot confirm twice', format('select public.ov_confirm_brand_po(%L, null)', b), 'already confirmed');

  perform public.ov_confirm_brand_po(b2, '2026-12-24');
  perform test.eq('confirming a PO not marked submitted marks it submitted too',
    (select submitted_on from public.brand_pos where id = b2), '2026-12-24'::date);

  cpo := test.flow_import(fx, 'C-1b');
  b := test.bpo(cpo, fx->>'brand');
  update public.store_brand_accounts set order_cap = 1 where id = (fx->>'acct')::uuid;
  perform test.raises('a PO over the ordering cap can''t be confirmed around it',
    format('select public.ov_confirm_brand_po(%L, null)', b), 'Over the cap');
end $$;
rollback;

begin;
do $$
declare fx jsonb := test.flow_fixture(); cpo uuid; b uuid; red uuid;
begin
  cpo := test.flow_import(fx, 'C-2');
  b := test.bpo(cpo, fx->>'brand'); red := test.line(b, 'Red Sands');
  perform public.ov_set_line_statuses(b, jsonb_build_array(jsonb_build_object('brand_po_line_id', red, 'status', 'discontinued')));
  perform public.ov_confirm_brand_po(b, null);
  perform test.eq('a Discontinued line stays Discontinued', (select line_status::text from public.brand_po_lines where id = red), 'discontinued');
end $$;
rollback;

begin;
do $$
declare fx jsonb := test.flow_fixture(); cpo uuid; b uuid; peahi uuid; red uuid; doc uuid; r1 uuid; r2 uuid; inv uuid; ids uuid[];
begin
  insert into public.documents (kind, file_name, size_bytes, data) values ('brand_invoice', 'inv.pdf', 1, 'x') returning id into doc;
  cpo := test.flow_import(fx, 'C-3');
  b := test.bpo(cpo, fx->>'brand'); peahi := test.line(b, 'Peahi'); red := test.line(b, 'Red Sands');
  perform test.raises('no number and no file is refused', format('select test.recv(%L, %L, 1, null)', b, peahi), 'Upload the brand invoice');
  perform public.ov_set_line_statuses(b, jsonb_build_array(jsonb_build_object('brand_po_line_id', red, 'status', 'backordered')));

  r1 := public.ov_receive_and_ship(b, '2026-12-28', '  ', doc, null, null, null, jsonb_build_array(
    jsonb_build_object('brand_po_line_id', peahi, 'quantity', 4, 'list_cost', '100'),
    jsonb_build_object('brand_po_line_id', red, 'quantity', 5, 'list_cost', '100')));
  perform test.ok('with the file uploaded, no number is needed',
    (select brand_invoice_number is null and document_id = doc from public.receivings where id = r1));
  r2 := test.recv(b, peahi, 6, 'MJ-2');
  perform test.eq('everything arrived: Shipped', (select status::text from public.brand_pos where id = b), 'shipped');

  -- One line of the first receiving.
  perform test.eq('5 frames taken back',
    public.ov_undo_receiving(array(select id from public.receiving_lines where receiving_id = r1 and brand_po_line_id = red)), 5);
  perform test.eq('nothing received on that line', (select qty_received from public.brand_po_lines where id = red), 0);
  perform test.eq('and it is Backordered again, as before', (select line_status::text from public.brand_po_lines where id = red), 'backordered');
  perform test.eq('the PO is Partially shipped', (select status::text from public.brand_pos where id = b), 'partially_shipped');
  perform test.ok('the other line keeps the receiving', exists (select 1 from public.shipments where receiving_id = r1));

  -- An invoiced receiving is refused, and nothing in the same request is moved.
  inv := public.ov_create_invoice(r2, '2026-12-28', 0, null);
  ids := array(select id from public.receiving_lines where receiving_id in (r1, r2));
  perform test.raises('invoiced frames are refused, naming the invoice', format('select public.ov_undo_receiving(%L)', ids), 'Already invoiced on OV-INV');
  perform test.eq('and nothing moved', (select qty_received from public.brand_po_lines where id = peahi), 10);
  perform public.ov_delete_record('invoice', inv, public.ov_delete_preview('invoice', inv)->>'token');

  perform test.eq('the rest can go back once the invoice is deleted', public.ov_undo_receiving(ids), 10);
  perform test.eq('no receivings left', (select count(*) from public.receivings where brand_po_id = b), 0::bigint);
  perform test.eq('its file is gone too', (select count(*) from public.documents where id = doc), 0::bigint);
  perform test.eq('the line is not confirmed again', (select line_status::text from public.brand_po_lines where id = peahi), 'pending');
  perform test.eq('the PO is New again', (select status::text from public.brand_pos where id = b), 'new');
  perform test.raises('a second try says so', format('select public.ov_undo_receiving(%L)', ids), 'already moved back');
  perform test.raises('history is still locked otherwise', 'delete from public.receiving_lines', 'cannot be changed or deleted')
    from test.recv(b, peahi, 1, 'MJ-3');
end $$;
rollback;

-- Received before the PO was confirmed, and a line discontinued after part of it arrived.
begin;
do $$
declare fx jsonb := test.flow_fixture(); cpo uuid; b uuid; peahi uuid; red uuid; r uuid; r2 uuid;
begin
  cpo := test.flow_import(fx, 'C-4');
  b := test.bpo(cpo, fx->>'brand'); peahi := test.line(b, 'Peahi'); red := test.line(b, 'Red Sands');
  r := test.recv(b, peahi, 4, 'MJ-1');
  perform public.ov_confirm_brand_po(b, null);
  perform test.eq('confirming a part-shipped PO leaves it Partially shipped', (select status::text from public.brand_pos where id = b), 'partially_shipped');
  r2 := test.recv(b, red, 2, 'MJ-2');
  perform public.ov_set_line_statuses(b, jsonb_build_array(jsonb_build_object('brand_po_line_id', red, 'status', 'discontinued')));
  perform public.ov_undo_receiving(array(select id from public.receiving_lines where receiving_id in (r, r2)));
  perform test.eq('taken back on a confirmed PO: In stock', (select line_status::text from public.brand_po_lines where id = peahi), 'in_stock');
  perform test.eq('the PO is Confirmed', (select status::text from public.brand_pos where id = b), 'confirmed');
  perform test.eq('2 frames of the discontinued line are open again',
    (select qty_ordered - qty_received - qty_closed from public.brand_po_lines where id = red), 2);
  perform test.eq('and can be received', (select line_status::text from public.brand_po_lines where id = red), 'in_stock');
end $$;
rollback;

-- Deleting the whole shipment restores the status too.
begin;
do $$
declare fx jsonb := test.flow_fixture(); cpo uuid; b uuid; red uuid; r uuid;
begin
  cpo := test.flow_import(fx, 'C-5');
  b := test.bpo(cpo, fx->>'brand'); red := test.line(b, 'Red Sands');
  perform public.ov_set_line_statuses(b, jsonb_build_array(jsonb_build_object('brand_po_line_id', red, 'status', 'backordered')));
  r := test.recv(b, red, 5, 'MJ-1');
  perform public.ov_delete_record('shipment', r, public.ov_delete_preview('shipment', r)->>'token');
  perform test.eq('Backordered again after its shipment is deleted', (select line_status::text from public.brand_po_lines where id = red), 'backordered');
end $$;
rollback;
