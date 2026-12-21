-- The five tests stage 1 must pass (brief.md, "Tests stage 1 must pass"), plus the extra tests from the
-- owner's answers. Each block runs in its own transaction and is rolled back.

-- Shared fixture: a store per payout method, one brand, one customer at 5% markup, one frame.
create or replace function test.fixture() returns jsonb language plpgsql as $$
declare
  b uuid; f uuid; c uuid; s_profit uuid; s_list uuid; s_flat uuid; s_loss uuid;
  a_profit uuid; a_list uuid; a_flat uuid; a_loss uuid;
begin
  insert into public.brands (name) values ('Test Brand') returning id into b;
  insert into public.frames (brand_id, model, color, collection, upc) values (b, 'T100', 'Black', 'Core', 'T-UPC-1') returning id into f;
  insert into public.customers (company_name, ship_to_state, payment_terms_days) values ('Test Customer', 'NY', 30) returning id into c;
  insert into public.customer_markup_terms (customer_id, markup_pct, starts_on) values (c, 5, '2026-01-01');
  insert into public.stores (name) values ('Test Profit Store') returning id into s_profit;
  insert into public.stores (name) values ('Test List Store') returning id into s_list;
  insert into public.stores (name) values ('Test Flat Store') returning id into s_flat;
  insert into public.stores (name) values ('Test Loss Store') returning id into s_loss;
  insert into public.store_payout_terms (store_id, method, rate_pct, flat_amount, starts_on) values
    (s_profit, 'profit_pct', 50, null, '2026-01-01'),
    (s_list, 'list_cost_pct', 10, null, '2026-01-01'),
    (s_flat, 'flat_per_frame', null, 5, '2026-01-01'),
    (s_loss, 'flat_per_frame', null, 40, '2026-01-01');
  insert into public.store_rebate_share_terms (store_id, share_pct, starts_on)
    select unnest(array[s_profit, s_list, s_flat, s_loss]), 50, '2026-01-01';
  insert into public.store_brand_accounts (store_id, brand_id, account_number) values (s_profit, b, 'T-1') returning id into a_profit;
  insert into public.store_brand_accounts (store_id, brand_id, account_number) values (s_list, b, 'T-2') returning id into a_list;
  insert into public.store_brand_accounts (store_id, brand_id, account_number) values (s_flat, b, 'T-3') returning id into a_flat;
  insert into public.store_brand_accounts (store_id, brand_id, account_number) values (s_loss, b, 'T-4') returning id into a_loss;
  -- 20% account discount for every test store
  insert into public.discount_rules (brand_id, rule_type, name, discount_pct, stack_order, starts_on)
    values (b, 'promotion', 'Test 20%', 20, 1, '2026-01-01');
  return jsonb_build_object('brand', b, 'frame', f, 'customer', c,
    's_profit', s_profit, 's_list', s_list, 's_flat', s_flat, 's_loss', s_loss,
    'a_profit', a_profit, 'a_list', a_list, 'a_flat', a_flat, 'a_loss', a_loss);
end $$;

-- One frame (or more) through a store: customer PO -> brand PO -> receive -> ship -> invoice.
-- Returns the invoice id.
create or replace function test.sell(fx jsonb, p_store text, p_qty integer, p_list text, p_po text)
returns uuid language plpgsql as $$
declare cpo uuid; bpo uuid; rec uuid; line uuid;
begin
  cpo := public.ov_create_customer_po((fx->>'customer')::uuid, p_po, '2026-12-01', null, 'NY', null,
           jsonb_build_array(jsonb_build_object('frame_id', fx->>'frame', 'quantity', p_qty, 'store_id', fx->>('s_' || p_store))));
  select id into line from public.customer_po_lines where customer_po_id = cpo;
  bpo := public.ov_create_brand_po(cpo, (fx->>('a_' || p_store))::uuid, '2026-12-02', null, null,
           jsonb_build_array(jsonb_build_object('customer_po_line_id', line, 'list_cost', p_list)));
  rec := public.ov_receive(bpo, '2026-12-05', 'BI-' || p_po, 0, 0, null,
           (select jsonb_agg(jsonb_build_object('brand_po_line_id', id, 'quantity', p_qty)) from public.brand_po_lines where brand_po_id = bpo));
  perform public.ov_ship_receiving(rec, '2026-12-06', 'UPS', 'TRACK-' || p_po, null);
  return public.ov_create_invoice(rec, '2026-12-06', 0, null);
end $$;

-- 1. 20% then 10% off $100, applied one after another, gives $72.
begin;
do $$
declare fx jsonb := test.fixture(); cpo uuid; bpo uuid; line uuid;
begin
  perform test.eq('ov_apply_discounts(100, {20,10}) = 72', public.ov_apply_discounts(100, array[20, 10]::numeric[]), 72::numeric);
  perform test.eq('combined discount of 20% then 10% is 28%', public.ov_combined_discount_pct(array[20, 10]::numeric[]), 28.0000::numeric);

  -- Same through a real brand PO: rule 20% (order 1) and a 10% volume rule (order 2, 100+ frames).
  insert into public.discount_rules (brand_id, rule_type, name, min_quantity, discount_pct, stack_order, starts_on)
    values ((fx->>'brand')::uuid, 'volume', 'Test volume 10%', 100, 10, 2, '2026-01-01');
  cpo := public.ov_create_customer_po((fx->>'customer')::uuid, 'T-STACK', '2026-12-01', null, 'NY', null,
           jsonb_build_array(jsonb_build_object('frame_id', fx->>'frame', 'quantity', 100, 'store_id', fx->>'s_profit')));
  select id into line from public.customer_po_lines where customer_po_id = cpo;
  bpo := public.ov_create_brand_po(cpo, (fx->>'a_profit')::uuid, '2026-12-02', null, null,
           jsonb_build_array(jsonb_build_object('customer_po_line_id', line, 'list_cost', '100.00')));
  perform test.eq('brand PO line: $100 list with 20% then 10% costs the store $72',
    (select net_unit_cost from public.brand_po_lines where brand_po_id = bpo), 72.0000::numeric);
  perform test.eq('both rules saved on the line, in order',
    (select jsonb_agg(e->>'discount_pct') from public.brand_po_lines, jsonb_array_elements(rule_discounts) e where brand_po_id = bpo),
    '["20.0000", "10.0000"]'::jsonb);
end $$;
rollback;

-- Volume minimum counts every frame on the brand PO (owner decision 21 Dec 2026).
begin;
do $$
declare fx jsonb := test.fixture(); f2 uuid; cpo uuid; bpo uuid;
begin
  insert into public.frames (brand_id, model, upc) values ((fx->>'brand')::uuid, 'T200', 'T-UPC-2') returning id into f2;
  insert into public.discount_rules (brand_id, rule_type, name, min_quantity, discount_pct, stack_order, starts_on)
    values ((fx->>'brand')::uuid, 'volume', 'Test volume 10%', 100, 10, 2, '2026-01-01');
  cpo := public.ov_create_customer_po((fx->>'customer')::uuid, 'T-VOL', '2026-12-01', null, 'NY', null,
           jsonb_build_array(jsonb_build_object('frame_id', fx->>'frame', 'quantity', 60, 'store_id', fx->>'s_profit'),
                             jsonb_build_object('frame_id', f2, 'quantity', 40, 'store_id', fx->>'s_profit')));
  bpo := public.ov_create_brand_po(cpo, (fx->>'a_profit')::uuid, '2026-12-02', null, null,
           (select jsonb_agg(jsonb_build_object('customer_po_line_id', id, 'list_cost', '100')) from public.customer_po_lines where customer_po_id = cpo));
  perform test.eq('60 + 40 frames on one brand PO reach the 100-frame volume tier on each line',
    (select array_agg(net_unit_cost order by qty_ordered) from public.brand_po_lines where brand_po_id = bpo),
    array[72.0000, 72.0000]::numeric[]);
end $$;
rollback;

-- 2. A PO for 100 with 80 received shows Partially received with 20 on back order. The 80 can be
--    shipped and invoiced alone. Receiving the last 20 closes the PO.
begin;
do $$
declare fx jsonb := test.fixture(); cpo uuid; bpo uuid; line uuid; bline uuid; rec1 uuid; rec2 uuid; inv uuid;
begin
  cpo := public.ov_create_customer_po((fx->>'customer')::uuid, 'T-PARTIAL', '2026-12-01', null, 'NY', null,
           jsonb_build_array(jsonb_build_object('frame_id', fx->>'frame', 'quantity', 100, 'store_id', fx->>'s_profit')));
  select id into line from public.customer_po_lines where customer_po_id = cpo;
  bpo := public.ov_create_brand_po(cpo, (fx->>'a_profit')::uuid, '2026-12-02', 'STORE-456', null,
           jsonb_build_array(jsonb_build_object('customer_po_line_id', line, 'list_cost', '120.00')));
  select id into bline from public.brand_po_lines where brand_po_id = bpo;
  perform test.eq('new brand PO starts New', (select status from public.brand_pos where id = bpo), 'new'::public.brand_po_status);
  perform test.ok('either PO number finds the order',
    cpo in (select public.ov_find_orders('T-PARTIAL')) and cpo in (select public.ov_find_orders('STORE-456'))
    and cpo in (select public.ov_find_orders((select our_po_number from public.brand_pos where id = bpo))));

  rec1 := public.ov_receive(bpo, '2026-12-05', 'BI-1', 0, 0, null,
            jsonb_build_array(jsonb_build_object('brand_po_line_id', bline, 'quantity', 80)));
  perform test.eq('80 of 100 received: Partially received', (select status from public.brand_pos where id = bpo), 'partially_received'::public.brand_po_status);
  perform test.eq('20 on back order', (select qty_back_ordered from public.v_brand_po_lines where id = bline), 20);
  perform test.eq('back-order list shows the 20', (select qty_open from public.v_back_orders where brand_po_line_id = bline), 20);

  perform test.raises('cannot invoice before shipping', format('select public.ov_create_invoice(%L, %L, 0, null)', rec1, '2026-12-06'), 'shipped');
  perform public.ov_ship_receiving(rec1, '2026-12-06', 'UPS', '1Z-80', null);
  inv := public.ov_create_invoice(rec1, '2026-12-06', 10.00, null);
  perform test.eq('the 80 are invoiced alone', (select sum(quantity) from public.customer_invoice_lines where invoice_id = inv), 80::bigint);
  perform test.eq('invoice subtotal 80 x $126', (select subtotal from public.customer_invoices where id = inv), 10080.00::numeric);
  perform test.eq('NY tax 4% on goods only', (select tax_amount from public.customer_invoices where id = inv), 403.20::numeric);
  perform test.eq('total = goods + shipping + tax', (select total from public.customer_invoices where id = inv), 10493.20::numeric);
  perform test.raises('a pickup is invoiced only once', format('select public.ov_create_invoice(%L, %L, 0, null)', rec1, '2026-12-06'), 'already invoiced');

  perform test.raises('cannot receive more than is open',
    format('select public.ov_receive(%L, %L, %L, 0, 0, null, %L)', bpo, '2026-12-08', 'BI-X',
           jsonb_build_array(jsonb_build_object('brand_po_line_id', bline, 'quantity', 21))), 'only 20 still open');

  rec2 := public.ov_receive(bpo, '2026-12-09', 'BI-2', 0, 0, null,
            jsonb_build_array(jsonb_build_object('brand_po_line_id', bline, 'quantity', 20)));
  perform test.eq('last 20 received: Fully received and closed', (select status from public.brand_pos where id = bpo), 'closed'::public.brand_po_status);
  perform test.eq('nothing left on back order', (select count(*) from public.v_back_orders where brand_po_line_id = bline), 0::bigint);
  perform test.eq('both receivings stay linked to the same PO', (select count(*) from public.receivings where brand_po_id = bpo), 2::bigint);
end $$;
rollback;

-- Closing a back order short (with a note) lets the PO close.
begin;
do $$
declare fx jsonb := test.fixture(); cpo uuid; bpo uuid; line uuid; bline uuid;
begin
  cpo := public.ov_create_customer_po((fx->>'customer')::uuid, 'T-SHORT', '2026-12-01', null, 'NY', null,
           jsonb_build_array(jsonb_build_object('frame_id', fx->>'frame', 'quantity', 100, 'store_id', fx->>'s_profit')));
  select id into line from public.customer_po_lines where customer_po_id = cpo;
  bpo := public.ov_create_brand_po(cpo, (fx->>'a_profit')::uuid, '2026-12-02', null, null,
           jsonb_build_array(jsonb_build_object('customer_po_line_id', line, 'list_cost', '120.00')));
  select id into bline from public.brand_po_lines where brand_po_id = bpo;
  perform public.ov_receive(bpo, '2026-12-05', 'BI-1', 0, 0, null, jsonb_build_array(jsonb_build_object('brand_po_line_id', bline, 'quantity', 80)));
  perform test.raises('closing short needs a note', format('select public.ov_close_back_order(%L, 20, %L, %L, null)', bline, 'closed_short', ' '), 'note');
  perform public.ov_close_back_order(bline, 20, 'closed_short', 'Brand discontinued the colour', '2026-12-15');
  perform test.eq('closed short: PO is Fully received and closed', (select status from public.brand_pos where id = bpo), 'closed'::public.brand_po_status);
end $$;
rollback;

-- 3. Changing a discount or payout rule leaves every past purchase unchanged.
begin;
do $$
declare fx jsonb := test.fixture(); inv uuid; before jsonb; after jsonb; cpo2 uuid; line2 uuid; bpo2 uuid;
begin
  inv := test.sell(fx, 'profit', 10, '120.00', 'T-HIST');
  select jsonb_agg(to_jsonb(p) - 'updated_at' order by id) into before from public.profit_lines p where invoice_id = inv;

  update public.discount_rules set discount_pct = 35 where brand_id = (fx->>'brand')::uuid;
  update public.store_payout_terms set rate_pct = 80 where store_id = (fx->>'s_profit')::uuid;
  update public.partner_split_terms set owner_pct = 70, partner_pct = 30;
  update public.customer_markup_terms set markup_pct = 15 where customer_id = (fx->>'customer')::uuid;

  select jsonb_agg(to_jsonb(p) - 'updated_at' order by id) into after from public.profit_lines p where invoice_id = inv;
  perform test.eq('profit lines unchanged after rule changes', after, before);
  perform test.eq('brand PO line keeps its saved 20% and $96 cost',
    (select net_unit_cost from public.brand_po_lines l join public.customer_po_lines c on c.id = l.customer_po_line_id
      join public.customer_pos p on p.id = c.customer_po_id where p.po_number = 'T-HIST'), 96.0000::numeric);
  perform test.eq('customer PO keeps its saved 5% markup',
    (select markup_pct from public.customer_pos where po_number = 'T-HIST'), 5.0000::numeric);
  perform test.eq('invoice unchanged', (select subtotal from public.customer_invoices where id = inv), 1260.00::numeric);
  perform test.raises('saved terms on an order line cannot be edited',
    format('update public.customer_po_lines set payout_rate_pct = 80 where customer_po_id = (select id from public.customer_pos where po_number = %L)', 'T-HIST'),
    'cannot change');
  perform test.raises('received prices cannot be edited',
    format('update public.brand_po_lines set list_cost = 1 where frame_id = %L', fx->>'frame'), 'locked');
  perform test.raises('issued invoice cannot be changed',
    format('update public.customer_invoices set shipping_amount = 99 where id = %L', inv), 'cannot be changed');
  perform test.raises('issued invoice cannot be deleted',
    format('delete from public.customer_invoices where id = %L', inv), 'cannot be deleted');

  -- A new order made after the change uses the new terms.
  cpo2 := public.ov_create_customer_po((fx->>'customer')::uuid, 'T-HIST-2', '2026-12-01', null, 'NY', null,
           jsonb_build_array(jsonb_build_object('frame_id', fx->>'frame', 'quantity', 1, 'store_id', fx->>'s_profit')));
  select id into line2 from public.customer_po_lines where customer_po_id = cpo2;
  perform test.eq('new order copies the new payout rate', (select payout_rate_pct from public.customer_po_lines where id = line2), 80.0000::numeric);
  bpo2 := public.ov_create_brand_po(cpo2, (fx->>'a_profit')::uuid, '2026-12-02', null, null,
           jsonb_build_array(jsonb_build_object('customer_po_line_id', line2, 'list_cost', '100')));
  perform test.eq('new brand PO uses the new 35% discount', (select net_unit_cost from public.brand_po_lines where brand_po_id = bpo2), 65.0000::numeric);
end $$;
rollback;

-- 4. Each payout method gives the correct store payout and partner split.
--    $120 list, 20% discount -> store cost $96; customer price $126 (5% markup); profit $30.
begin;
do $$
declare fx jsonb := test.fixture(); p record;
begin
  perform test.sell(fx, 'profit', 1, '120.00', 'T-M1');
  perform test.sell(fx, 'list', 1, '120.00', 'T-M2');
  perform test.sell(fx, 'flat', 1, '120.00', 'T-M3');

  select * into p from public.v_profit_lines where customer_po_number = 'T-M1';
  perform test.eq('profit = $126 - $96 = $30', p.profit, '30.00');
  perform test.eq('50% of profit: store payout $15', p.store_payout, '15.00');
  perform test.eq('50% of profit: owner $7.50', p.owner_share, '7.50');
  perform test.eq('50% of profit: partner $7.50', p.partner_share, '7.50');
  perform test.eq('we owe the store its cost + payout = $111', p.owed_to_store, '111.00');

  select * into p from public.v_profit_lines where customer_po_number = 'T-M2';
  perform test.eq('10% of $120 list cost: store payout $12', p.store_payout, '12.00');
  perform test.eq('list cost %: owner $9', p.owner_share, '9.00');
  perform test.eq('list cost %: partner $9', p.partner_share, '9.00');

  select * into p from public.v_profit_lines where customer_po_number = 'T-M3';
  perform test.eq('flat $5 per frame: store payout $5', p.store_payout, '5.00');
  perform test.eq('flat fee: owner $12.50', p.owner_share, '12.50');
  perform test.eq('flat fee: partner $12.50', p.partner_share, '12.50');

  perform test.eq('pure function: profit % payout', public.ov_store_payout('profit_pct', 50, null, 1, 120, 30), 15.00::numeric);
  perform test.eq('pure function: list cost % payout', public.ov_store_payout('list_cost_pct', 10, null, 1, 120, 30), 12.00::numeric);
  perform test.eq('pure function: flat fee payout', public.ov_store_payout('flat_per_frame', null, 5, 1, 120, 30), 5.00::numeric);
  perform test.eq('odd cent goes to the partner so shares add up', public.ov_owner_share(0.03, 50), 0.02::numeric);
end $$;
rollback;

-- 5. An expected rebate does not change profit until it is marked received.
begin;
do $$
declare fx jsonb := test.fixture(); r uuid; s0 record; s1 record; s2 record;
begin
  perform test.sell(fx, 'profit', 1, '120.00', 'T-REB');
  select * into s0 from public.ov_profit_summary(p_brand_id => (fx->>'brand')::uuid);
  insert into public.rebate_entries (brand_id, store_id, period_start, period_end, amount, status)
    values ((fx->>'brand')::uuid, (fx->>'s_profit')::uuid, '2026-10-01', '2026-12-31', 100.00, 'expected') returning id into r;
  perform public.ov_split_rebate(r);
  select * into s1 from public.ov_profit_summary(p_brand_id => (fx->>'brand')::uuid);
  perform test.eq('expected rebate: owner total unchanged', s1.owner_total, s0.owner_total);
  perform test.eq('expected rebate: partner total unchanged', s1.partner_total, s0.partner_total);
  perform test.eq('expected rebate shown separately', s1.rebates_pending, '100.00');

  update public.rebate_entries set status = 'received', received_on = '2026-12-20' where id = r;
  select * into s2 from public.ov_profit_summary(p_brand_id => (fx->>'brand')::uuid);
  perform test.eq('received rebate: store keeps 50%, Oasys Vision gets $50', s2.rebates_received_oasys, '50.00');
  perform test.eq('received rebate: owner total up $25', s2.owner_total::numeric, s0.owner_total::numeric + 25);
  perform test.eq('received rebate: partner total up $25', s2.partner_total::numeric, s0.partner_total::numeric + 25);
  perform test.eq('no longer pending', s2.rebates_pending, '0');
end $$;
rollback;

-- Extra: a loss is flagged but the store is still paid its terms.
begin;
do $$
declare fx jsonb := test.fixture(); p record;
begin
  perform test.sell(fx, 'loss', 1, '120.00', 'T-LOSS');
  select * into p from public.v_profit_lines where customer_po_number = 'T-LOSS';
  perform test.eq('flat $40 payout paid in full', p.store_payout, '40.00');
  perform test.eq('Oasys Vision share is -$10', p.oasys_share, '-10.00');
  perform test.ok('line flagged for review', p.loss_flag);
end $$;
rollback;

-- Extra: a return reverses the store's cost and payout; a price correction follows profit.
begin;
do $$
declare fx jsonb := test.fixture(); inv uuid; l uuid; s record;
begin
  inv := test.sell(fx, 'profit', 2, '120.00', 'T-RET');
  select id into l from public.customer_invoice_lines where invoice_id = inv;
  perform public.ov_create_credit_note(inv, '2026-12-15', 'return', 'One frame returned',
    0, jsonb_build_array(jsonb_build_object('invoice_line_id', l, 'quantity', 1)));
  select sum(revenue) rev, sum(store_cost) cost, sum(store_payout) pay, sum(owed_to_store) owed, sum(oasys_share) oas
    into s from public.profit_lines where invoice_id = inv;
  perform test.eq('after returning 1 of 2: revenue $126', s.rev, 126.00::numeric);
  perform test.eq('store cost reversed for the returned frame: $96', s.cost, 96.00::numeric);
  perform test.eq('store payout reversed for the returned frame: $15', s.pay, 15.00::numeric);
  perform test.eq('we owe the store nothing for the returned frame', s.owed, 111.00::numeric);
  perform test.eq('Oasys Vision keeps $15 for the frame kept', s.oas, 15.00::numeric);
  perform test.raises('cannot return more than was invoiced',
    format('select public.ov_create_credit_note(%L, %L, %L, %L, 0, %L)', inv, '2026-12-16', 'return', 'x',
      jsonb_build_array(jsonb_build_object('invoice_line_id', l, 'quantity', 2))), 'can still be returned');
  perform test.eq('invoice balance reduced by the credit incl. tax', public.ov_invoice_balance(inv), 131.04::numeric);

  -- Price correction of $10 on the remaining frame: store cost stays, payout follows profit (50%).
  perform public.ov_create_credit_note(inv, '2026-12-16', 'price_correction', 'Agreed $10 off',
    0, jsonb_build_array(jsonb_build_object('invoice_line_id', l, 'amount', '10.00')));
  select sum(revenue) rev, sum(store_cost) cost, sum(store_payout) pay, sum(oasys_share) oas
    into s from public.profit_lines where invoice_id = inv;
  perform test.eq('price correction: revenue $116', s.rev, 116.00::numeric);
  perform test.eq('price correction: store cost unchanged at $96', s.cost, 96.00::numeric);
  perform test.eq('price correction: payout follows profit, $10', s.pay, 10.00::numeric);
  perform test.eq('price correction: Oasys Vision share $10', s.oas, 10.00::numeric);
end $$;
rollback;

-- Extra: a returned frame the store was already paid for leaves the store owing it back.
begin;
do $$
declare fx jsonb := test.fixture(); inv uuid; l uuid; pay uuid;
begin
  inv := test.sell(fx, 'profit', 1, '120.00', 'T-PAID');
  perform public.ov_record_customer_payment((fx->>'customer')::uuid, '2026-12-10', 'ach', 131.04, 0, 'ACH-1', null,
    jsonb_build_array(jsonb_build_object('invoice_id', inv, 'amount', '131.04')));
  perform test.eq('invoice paid', (select status from public.customer_invoices where id = inv), 'paid'::public.invoice_status);
  perform test.eq('store due $111 once the customer pays', (select due_now from public.v_store_balances where store_id = (fx->>'s_profit')::uuid), '111.00');
  pay := public.ov_record_store_payout((fx->>'s_profit')::uuid, '2026-12-12', 'ach', 'P-1', null,
    array(select id from public.profit_lines where invoice_id = inv));
  perform test.eq('payout recorded for $111', (select amount from public.store_payouts where id = pay), 111.00::numeric);
  select id into l from public.customer_invoice_lines where invoice_id = inv;
  perform public.ov_create_credit_note(inv, '2026-12-15', 'defect', 'Hinge broken', 0,
    jsonb_build_array(jsonb_build_object('invoice_line_id', l, 'quantity', 1)));
  perform test.eq('store owes $111 back (shown as a negative amount due)',
    (select due_now from public.v_store_balances where store_id = (fx->>'s_profit')::uuid), '-111.00');
end $$;
rollback;

-- Extra: a card surcharge leaves profit unchanged.
begin;
do $$
declare fx jsonb := test.fixture(); inv uuid; s0 record; s1 record;
begin
  inv := test.sell(fx, 'profit', 1, '120.00', 'T-CARD');
  select * into s0 from public.ov_profit_summary(p_customer_id => (fx->>'customer')::uuid);
  perform public.ov_record_customer_payment((fx->>'customer')::uuid, '2026-12-10', 'card', 131.04, 3.93, 'CARD-1', null,
    jsonb_build_array(jsonb_build_object('invoice_id', inv, 'amount', '131.04')));
  select * into s1 from public.ov_profit_summary(p_customer_id => (fx->>'customer')::uuid);
  perform test.eq('card surcharge: profit unchanged', s1.profit, s0.profit);
  perform test.eq('card surcharge: store payout unchanged', s1.store_payout, s0.store_payout);
  perform test.eq('invoice fully paid by the payment amount (surcharge separate)',
    (select status from public.customer_invoices where id = inv), 'paid'::public.invoice_status);
  perform test.raises('surcharge only on card payments',
    format('insert into public.customer_payments (customer_id, received_on, method, amount, card_surcharge) values (%L, %L, %L, 1, 1)',
      fx->>'customer', '2026-12-10', 'ach'), 'check constraint');
end $$;
rollback;

-- Extra: a discount override needs a note, and is saved with the line.
begin;
do $$
declare fx jsonb := test.fixture(); cpo uuid; line uuid; bpo uuid;
begin
  cpo := public.ov_create_customer_po((fx->>'customer')::uuid, 'T-OVR', '2026-12-01', null, 'NY', null,
           jsonb_build_array(jsonb_build_object('frame_id', fx->>'frame', 'quantity', 1, 'store_id', fx->>'s_profit')));
  select id into line from public.customer_po_lines where customer_po_id = cpo;
  perform test.raises('override without a note is refused',
    format('select public.ov_create_brand_po(%L, %L, %L, null, null, %L)', cpo, fx->>'a_profit', '2026-12-02',
      jsonb_build_array(jsonb_build_object('customer_po_line_id', line, 'list_cost', '120', 'override_discount_pct', '25'))), 'needs a note');
  bpo := public.ov_create_brand_po(cpo, (fx->>'a_profit')::uuid, '2026-12-02', null, null,
    jsonb_build_array(jsonb_build_object('customer_po_line_id', line, 'list_cost', '120', 'override_discount_pct', '25', 'override_note', 'Matches brand PO')));
  perform test.eq('override: 25% off $120 = $90', (select net_unit_cost from public.brand_po_lines where brand_po_id = bpo), 90.0000::numeric);
  perform test.ok('override flagged with its note', (select discount_overridden and override_note = 'Matches brand PO' from public.brand_po_lines where brand_po_id = bpo));
end $$;
rollback;

-- Extra: a resale-exempt customer is charged no sales tax; default is off.
begin;
do $$
declare fx jsonb := test.fixture(); inv uuid;
begin
  perform test.ok('resale exemption is off by default', not (select resale_exempt from public.customers where id = (fx->>'customer')::uuid));
  update public.customers set resale_exempt = true where id = (fx->>'customer')::uuid;
  inv := test.sell(fx, 'profit', 1, '120.00', 'T-EXEMPT');
  perform test.eq('exempt: no tax', (select tax_amount from public.customer_invoices where id = inv), 0.00::numeric);
end $$;
rollback;

-- Audit history records changes.
begin;
do $$
declare s uuid;
begin
  insert into public.stores (name) values ('Audit Store') returning id into s;
  update public.stores set phone = '555' where id = s;
  perform test.eq('insert and update recorded in audit history',
    (select array_agg(action order by id) from public.audit_log where row_id = s), array['INSERT', 'UPDATE']);
end $$;
rollback;
