-- The simpler order flow (owner, 23 Dec 2026): upload -> one brand PO per brand -> submitted -> line statuses
-- -> receive against the brand invoice (= shipped) -> invoice -> paid -> profit split with the store.
-- Made-up data only. Each block is rolled back.

create or replace function test.flow_fixture() returns jsonb language plpgsql as $$
declare b uuid; b2 uuid; c uuid; s uuid; s2 uuid; a uuid;
begin
  insert into public.brands (name, profit_type, profit_value) values ('Test Maui', 'pct', 5) returning id into b;
  insert into public.brands (name, profit_type, profit_value) values ('Test Oak', 'per_frame', 3) returning id into b2;
  insert into public.customers (company_name, ship_to_state, payment_terms_days, shipping_address)
    values ('Test EZ', 'NY', 30, '1 Test St') returning id into c;
  insert into public.stores (name) values ('Test Glasses Guy') returning id into s;
  insert into public.stores (name) values ('Test No Accounts') returning id into s2;
  insert into public.store_payout_terms (store_id, method, rate_pct, starts_on) values (s, 'profit_pct', 50, '2026-01-01'),
    (s2, 'profit_pct', 50, '2026-01-01');
  insert into public.store_rebate_share_terms (store_id, share_pct, starts_on) values (s, 50, '2026-01-01'), (s2, 50, '2026-01-01');
  insert into public.store_brand_accounts (store_id, brand_id, account_number, brand_discount_pct, customer_discount_pct,
                                           po_columns, po_file_type)
    values (s, b, 'TM-1', 20, 15, '[{"from":"UPC","to":"UPC Code"},{"from":"QTY","to":"Quantity"}]', 'xlsx') returning id into a;
  insert into public.store_brand_accounts (store_id, brand_id, account_number, brand_discount_pct, customer_discount_pct)
    values (s, b2, 'TO-1', 10, 0);
  return jsonb_build_object('brand', b, 'brand2', b2, 'customer', c, 'store', s, 'store_no_acct', s2, 'acct', a);
end $$;

create or replace function test.flow_import(fx jsonb, p_po text) returns uuid language plpgsql as $$
begin
  return public.ov_import_customer_po((fx->>'customer')::uuid, (fx->>'store')::uuid, p_po, '2026-12-22', null,
    '["UPC","QTY","BRAND","MODEL"]'::jsonb,
    jsonb_build_array(
      jsonb_build_object('brand_id', fx->>'brand', 'upc', '0123456789012', 'model', 'Peahi', 'color', 'Black', 'size', '65',
                         'quantity', 10, 'row', jsonb_build_object('UPC', '0123456789012', 'QTY', '10', 'BRAND', 'Test Maui', 'MODEL', 'Peahi')),
      jsonb_build_object('brand_id', fx->>'brand', 'upc', '0123456789029', 'model', 'Red Sands', 'quantity', 5,
                         'row', jsonb_build_object('UPC', '0123456789029', 'QTY', '5', 'BRAND', 'Test Maui', 'MODEL', 'Red Sands')),
      jsonb_build_object('brand_id', fx->>'brand2', 'upc', '0999', 'model', 'Holbrook', 'quantity', 2,
                         'row', jsonb_build_object('UPC', '0999', 'QTY', '2', 'BRAND', 'Test Oak', 'MODEL', 'Holbrook')),
      jsonb_build_object('brand_id', fx->>'brand', 'upc', '', 'model', 'Zero line', 'quantity', 0, 'row', '{}'::jsonb)));
end $$;

-- Pricing: the owner's example.
begin;
do $$
begin
  perform test.eq('$100, 15% off for the customer, +5% profit on $85 = $89.25',
    public.ov_customer_price(100, 15, 'pct', 5), 89.25::numeric);
  perform test.eq('$100, 15% off, + $3 per frame = $88.00', public.ov_customer_price(100, 15, 'per_frame', 3), 88.00::numeric);
  perform test.eq('our cost: $100 less 20% = $80', public.ov_our_cost(100, 20), 80.0000::numeric);
  perform test.eq('price rounds half-up once at the end: $69.57, 15% off, +5% = $62.09',
    public.ov_customer_price(69.57, 15, 'pct', 5), 62.09::numeric);
  perform test.eq('UPC compare ignores leading zeros and punctuation', public.ov_normalize_upc('0012-345'), '12345');
end $$;
rollback;

-- Import: one brand PO per brand, rules copied, zero-quantity rows skipped, frames matched by UPC.
begin;
do $$
declare fx jsonb := test.flow_fixture(); cpo uuid; bpo public.brand_pos; n integer; f uuid;
begin
  insert into public.frames (brand_id, model, upc) values ((fx->>'brand')::uuid, 'Existing Peahi', '123456789012') returning id into f;
  cpo := test.flow_import(fx, 'EZ-1');
  perform test.eq('two brands in the file make two brand POs', (select count(*) from public.brand_pos where customer_po_id = cpo), 2::bigint);
  perform test.eq('the zero-quantity row is skipped', (select count(*) from public.customer_po_lines where customer_po_id = cpo), 3::bigint);
  perform test.eq('UPC 0123456789012 matches the frame saved as 123456789012',
    (select frame_id from public.customer_po_lines where customer_po_id = cpo and source_row->>'MODEL' = 'Peahi'), f);
  select * into bpo from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand')::uuid;
  perform test.eq('brand discount copied from the store''s account', bpo.brand_discount_pct, 20.0000::numeric);
  perform test.eq('customer discount copied from the store''s account', bpo.customer_discount_pct, 15.0000::numeric);
  perform test.eq('profit copied from the brand', bpo.profit_value, 5.0000::numeric);
  perform test.ok('file named with our PO number', bpo.file_name = bpo.our_po_number || '.xlsx');
  perform test.eq('a new brand PO is New', bpo.status, 'new'::public.brand_po_status);
  perform test.eq('the customer''s row is kept for the brand file',
    (select source_row->>'QTY' from public.customer_po_lines where customer_po_id = cpo and source_row->>'MODEL' = 'Red Sands'), '5');
  perform test.raises('a store without an account for the brand is refused',
    format('select public.ov_import_customer_po(%L, %L, %L, %L, null, %L, %L)', fx->>'customer', fx->>'store_no_acct', 'EZ-2', '2026-12-22',
      '[]', jsonb_build_array(jsonb_build_object('brand_id', fx->>'brand', 'model', 'X', 'quantity', 1, 'row', '{}'::jsonb))),
    'no account');
end $$;
rollback;

-- Statuses, receiving, invoice, payment and the split.
begin;
do $$
declare
  fx jsonb := test.flow_fixture(); cpo uuid; bpo uuid; l_peahi uuid; l_red uuid; rec uuid; inv uuid;
  other_cpo uuid; other_bpo uuid; new_cpo uuid;
  pl public.profit_lines; il public.customer_invoice_lines;
begin
  cpo := test.flow_import(fx, 'EZ-3');
  other_cpo := test.flow_import(fx, 'EZ-3B');
  select id into other_bpo from public.brand_pos where customer_po_id = other_cpo and brand_id = (fx->>'brand')::uuid;
  select id into bpo from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand')::uuid;
  select l.id into l_peahi from public.brand_po_lines l join public.frames f on f.id = l.frame_id where l.brand_po_id = bpo and f.model = 'Peahi';
  select l.id into l_red from public.brand_po_lines l join public.frames f on f.id = l.frame_id where l.brand_po_id = bpo and f.model = 'Red Sands';

  perform public.ov_submit_brand_po(bpo, '2026-12-22');
  perform test.eq('marked submitted: Submitted', (select status from public.brand_pos where id = bpo), 'submitted'::public.brand_po_status);
  perform test.raises('cannot submit twice', format('select public.ov_submit_brand_po(%L, null)', bpo), 'already submitted');

  perform public.ov_set_line_statuses(bpo, jsonb_build_array(
    jsonb_build_object('brand_po_line_id', l_peahi, 'status', 'backordered'),
    jsonb_build_object('brand_po_line_id', l_red, 'status', 'discontinued')));
  perform test.eq('discontinued closes the open quantity', (select qty_closed from public.brand_po_lines where id = l_red), 5);
  perform test.raises('a discontinued line cannot be reopened',
    format('select public.ov_set_line_statuses(%L, %L)', bpo, jsonb_build_array(jsonb_build_object('brand_po_line_id', l_red, 'status', 'in_stock'))),
    'cannot be reopened');
  perform test.eq('still Submitted while nothing has shipped', (select status from public.brand_pos where id = bpo), 'submitted'::public.brand_po_status);

  -- Edit the pricing on the PO, then put it back. A changed discount is saved as the store's too (owner, 28 Dec).
  perform public.ov_update_brand_po_pricing(bpo, 25, 15, 'pct', 5);
  perform test.eq('pricing editable per PO', (select brand_discount_pct from public.brand_pos where id = bpo), 25.0000::numeric);
  perform test.eq('the store''s discount for the brand follows the PO; the customer''s one, not changed, stays',
    (select brand_discount_pct || ' ' || customer_discount_pct from public.store_brand_accounts where id = (fx->>'acct')::uuid), '25.0000 15.0000');
  perform test.eq('another PO of the same store and brand keeps its discount',
    (select brand_discount_pct from public.brand_pos where id = other_bpo), 20.0000::numeric);
  perform test.eq('the store''s discount for its other brand stays',
    (select brand_discount_pct from public.store_brand_accounts where store_id = (fx->>'store')::uuid and brand_id = (fx->>'brand2')::uuid), 10.0000::numeric);
  new_cpo := test.flow_import(fx, 'EZ-3C');
  perform test.eq('the next PO starts with the new discount',
    (select brand_discount_pct from public.brand_pos where customer_po_id = new_cpo and brand_id = (fx->>'brand')::uuid), 25.0000::numeric);
  perform public.ov_update_brand_po_pricing(other_bpo, 20, 15, 'pct', 6);
  perform test.eq('changing only the profit on an older PO does not bring its old discount back',
    (select brand_discount_pct from public.store_brand_accounts where id = (fx->>'acct')::uuid), 25.0000::numeric);
  perform public.ov_update_brand_po_pricing(bpo, 20, 15, 'pct', 5);
  perform test.eq('changed back on the PO, changed back on the store',
    (select brand_discount_pct from public.store_brand_accounts where id = (fx->>'acct')::uuid), 20.0000::numeric);

  update public.customers set import_columns = '{"expected_price": "PRICE"}' where id = (fx->>'customer')::uuid;
  update public.customer_po_lines set source_row = source_row || '{"PRICE": "$85.00"}' where id = (select customer_po_line_id from public.brand_po_lines where id = l_peahi);
  perform test.eq('price check: $100 gives cost $80, customer $85 before profit, $89.25 after; matches the customer''s $85',
    (select our_cost || ' ' || customer_before_profit || ' ' || customer_price || ' ' || expected_differs || ' ' || cost_differs
       from public.ov_preview_prices(bpo, jsonb_build_array(jsonb_build_object('brand_po_line_id', l_peahi, 'list_cost', '100.00', 'invoice_net', '80.00')))),
    '80.00 85.00 89.25 false false');
  perform test.eq('price check flags a brand charge that is not our discount',
    (select cost_differs from public.ov_preview_prices(bpo, jsonb_build_array(jsonb_build_object('brand_po_line_id', l_peahi, 'list_cost', '100', 'invoice_net', '82.00')))), true);
  perform test.eq('price check flags a customer price that differs',
    (select expected_differs from public.ov_preview_prices(bpo, jsonb_build_array(jsonb_build_object('brand_po_line_id', l_peahi, 'list_cost', '101')))), true);
  perform test.raises('every received item needs the brand invoice price',
    format('select public.ov_receive_and_ship(%L, %L, %L, null, null, null, null, %L)', bpo, '2026-12-28', 'MJ-1',
      jsonb_build_array(jsonb_build_object('brand_po_line_id', l_peahi, 'quantity', 4))), 'brand invoice price');
  rec := public.ov_receive_and_ship(bpo, '2026-12-28', 'MJ-1', null, 'UPS', '1Z', null,
    jsonb_build_array(jsonb_build_object('brand_po_line_id', l_peahi, 'quantity', 4, 'list_cost', '100.00')));
  perform test.eq('4 of 10 arrived: Partially shipped', (select status from public.brand_pos where id = bpo), 'partially_shipped'::public.brand_po_status);
  perform test.eq('an arrived back-ordered line is now in stock', (select line_status from public.brand_po_lines where id = l_peahi), 'in_stock'::public.line_status);
  perform test.ok('receiving also records the shipment', exists (select 1 from public.shipments where receiving_id = rec));
  perform test.raises('cannot receive more than is open',
    format('select public.ov_receive_and_ship(%L, %L, %L, null, null, null, null, %L)', bpo, '2026-12-29', 'MJ-2',
      jsonb_build_array(jsonb_build_object('brand_po_line_id', l_peahi, 'quantity', 7, 'list_cost', '100'))), 'only 6 still open');

  inv := public.ov_create_invoice(rec, '2026-12-28', 0, null);
  select * into il from public.customer_invoice_lines where invoice_id = inv;
  perform test.eq('customer pays $89.25 a frame', il.unit_price, 89.25::numeric);
  perform test.eq('4 frames = $357.00', il.line_subtotal, 357.00::numeric);
  select * into pl from public.profit_lines where invoice_id = inv;
  perform test.eq('our cost $80 a frame = $320.00', pl.store_cost, 320.00::numeric);
  perform test.eq('profit $9.25 a frame = $37.00', pl.profit, 37.00::numeric);
  perform test.eq('store gets 50% of the profit = $18.50', pl.store_payout, 18.50::numeric);
  perform test.eq('Oasys Vision keeps $18.50', pl.oasys_share, 18.50::numeric);
  perform test.eq('we owe the store its cost plus its share = $338.50', pl.owed_to_store, 338.50::numeric);
  perform test.eq('30-day terms', (select due_date from public.customer_invoices where id = inv), '2027-01-27'::date);
  perform test.raises('pricing is locked once invoiced',
    format('select public.ov_update_brand_po_pricing(%L, 10, 10, %L, 5)', bpo, 'pct'), 'locked');

  perform test.eq('not due to the store before the customer pays',
    (select due_now from public.v_store_balances where store_id = (fx->>'store')::uuid), '0');
  perform public.ov_record_customer_payment((fx->>'customer')::uuid, '2027-01-10', 'ach',
    (select total from public.customer_invoices where id = inv), 0, null, null,
    jsonb_build_array(jsonb_build_object('invoice_id', inv, 'amount', (select total from public.customer_invoices where id = inv)::text)));
  perform test.eq('once paid, the store''s $338.50 is due',
    (select due_now from public.v_store_balances where store_id = (fx->>'store')::uuid), '338.50');

  rec := public.ov_receive_and_ship(bpo, '2027-01-05', 'MJ-2', null, null, null, null,
    jsonb_build_array(jsonb_build_object('brand_po_line_id', l_peahi, 'quantity', 6, 'list_cost', '100.00')));
  perform test.eq('second shipment invoiced separately', (select count(*) from public.customer_invoices where customer_po_id = cpo), 1::bigint);
  perform test.eq('everything shipped or discontinued: Shipped', (select status from public.brand_pos where id = bpo), 'shipped'::public.brand_po_status);
end $$;
rollback;

-- Dollar-per-frame profit.
begin;
do $$
declare fx jsonb := test.flow_fixture(); cpo uuid; bpo uuid; rec uuid; inv uuid;
begin
  cpo := test.flow_import(fx, 'EZ-4');
  select id into bpo from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand2')::uuid;
  rec := public.ov_receive_and_ship(bpo, '2026-12-28', 'OK-1', null, null, null, null,
    (select jsonb_agg(jsonb_build_object('brand_po_line_id', id, 'quantity', 2, 'list_cost', '150')) from public.brand_po_lines where brand_po_id = bpo));
  inv := public.ov_create_invoice(rec, '2026-12-28', 0, null);
  perform test.eq('$150, no customer discount, + $3 a frame = $153.00',
    (select unit_price from public.customer_invoice_lines where invoice_id = inv), 153.00::numeric);
  perform test.eq('profit = 2 x ($153 - $135) = $36.00', (select profit from public.profit_lines where invoice_id = inv), 36.00::numeric);
end $$;
rollback;

-- The brand invoice's own net amount is our cost (its discount can differ by line, and it rounds per line).
begin;
do $$
declare fx jsonb := test.flow_fixture(); cpo uuid; bpo uuid; l uuid; rec uuid; inv uuid; pl public.profit_lines;
begin
  cpo := test.flow_import(fx, 'EZ-5');
  select id into bpo from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand')::uuid;
  select bl.id into l from public.brand_po_lines bl join public.frames f on f.id = bl.frame_id where bl.brand_po_id = bpo and f.model = 'Red Sands';
  rec := public.ov_receive_and_ship(bpo, '2026-12-28', 'MJ-9', null, null, null, null,
    jsonb_build_array(jsonb_build_object('brand_po_line_id', l, 'quantity', 3, 'list_cost', '180.00', 'net_amount', '405.00', 'backordered', true, 'codes', jsonb_build_array('zx12-34', 'SS0012-001'))));
  perform test.eq('the brand''s codes are remembered on the frame', (select brand_codes from public.v_brand_po_lines where id = l), array['SS0012-001', 'ZX12-34']);
  perform test.eq('the invoice says the rest is on back order', (select line_status from public.brand_po_lines where id = l), 'backordered'::public.line_status);
  inv := public.ov_create_invoice(rec, '2026-12-28', 0, null);
  select * into pl from public.profit_lines where invoice_id = inv;
  perform test.eq('our cost is the invoice''s net $405.00, not 3 x $180.00 less 20%', pl.store_cost, 405.00::numeric);
  perform test.eq('customer pays 3 x ($180.00 less 15%, +5%) = 3 x $160.65 = $481.95', pl.revenue, 481.95::numeric);
  perform test.eq('profit $76.95', pl.profit, 76.95::numeric);
end $$;
rollback;
