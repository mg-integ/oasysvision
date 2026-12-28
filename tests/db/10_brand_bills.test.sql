-- Upcoming bills (owner, 28 Dec 2026). Uses test.flow_fixture / test.flow_import from 03_simple_flow.
create or replace function test.bill_dues(p_bill uuid) returns text language sql as $$
  select string_agg(concat_ws(' ', coalesce(due_date::text, 'none'), amount::text, case when paid_on is not null then 'paid' end), ', '
                    order by due_date nulls last, created_at, id)
    from public.brand_bill_dues where brand_bill_id = p_bill
$$;
create or replace function test.bill_receive(p_bpo uuid, p_num text, p_model text, p_qty int, p_bill jsonb) returns uuid language sql as $$
  select public.ov_receive_with_bill(p_bpo, '2026-12-28', p_num, null, null, null, null,
    (select jsonb_build_array(jsonb_build_object('brand_po_line_id', l.id, 'quantity', p_qty, 'list_cost', '100.00'))
       from public.brand_po_lines l join public.frames f on f.id = l.frame_id where l.brand_po_id = p_bpo and f.model = p_model), p_bill)
$$;

begin;
do $$
declare
  fx jsonb := test.flow_fixture(); cpo uuid; bpo uuid; rec uuid; rec2 uuid; bill uuid; d uuid; v_before text;
  split jsonb := '{"invoice_date": "2026-12-28", "terms": "Net 30, 60, 90", "due_dates": ["2027-01-27", "2027-02-26", "2027-03-28"], "total": "1000.00"}';
begin
  cpo := test.flow_import(fx, 'EZ-B1');
  select id into bpo from public.brand_pos where customer_po_id = cpo and brand_id = (fx->>'brand')::uuid;

  perform test.raises('the invoice date is needed', format('select test.bill_receive(%L, %L, %L, 1, %L)', bpo, 'B-0', 'Peahi', '{}'), 'date on the brand invoice');
  rec := test.bill_receive(bpo, 'B-1', 'Peahi', 4, split);
  select brand_bill_id into bill from public.receivings where id = rec;
  perform test.eq('a split bill is three equal parts, the last takes the cent', test.bill_dues(bill),
    '2027-01-27 333.33, 2027-02-26 333.33, 2027-03-28 333.34');

  select id into d from public.brand_bill_dues where brand_bill_id = bill and due_date = '2027-01-27';
  select due_now || '/' || not_yet_due into v_before from public.v_store_balances where store_id = (fx->>'store')::uuid;
  perform public.ov_pay_bill_dues(array[d], '2027-01-20', 'CHK 1');
  perform test.eq('paying a bill does not change what we owe the store',
    (select due_now || '/' || not_yet_due from public.v_store_balances where store_id = (fx->>'store')::uuid), v_before);
  perform test.raises('a paid part cannot be paid twice', format('select public.ov_pay_bill_dues(array[%L]::uuid[], current_date, null)', d), 'already marked paid');

  perform public.ov_update_bill(bill, '{"invoice_date": "2026-12-28", "terms": "Net 60", "due_dates": ["2027-02-26"], "total": "900.00"}');
  perform test.eq('a correction keeps the paid part and moves the rest', test.bill_dues(bill), '2027-01-27 333.33 paid, 2027-02-26 566.67');
  perform test.raises('the total cannot go below what is paid',
    format('select public.ov_update_bill(%L, %L)', bill, '{"invoice_date": "2026-12-28", "total": "300"}'), 'already marked paid');
  perform test.raises('a paid bill stops the shipment''s delete',
    format('select public.ov_delete_record(%L, %L, public.ov_delete_preview(%L, %L)->>%L)', 'shipment', rec, 'shipment', rec, 'token'), 'marked paid');
  perform public.ov_unpay_bill_dues(array[d]);
  perform public.ov_delete_record('shipment', rec, public.ov_delete_preview('shipment', rec)->>'token');
  perform test.ok('deleting the shipment takes its unpaid bill', not exists (select 1 from public.brand_bills where id = bill));

  -- No printed total, and one invoice received in two goes.
  rec := test.bill_receive(bpo, 'B-2', 'Peahi', 2, '{"invoice_date": "2026-12-28", "terms": "Net 30", "due_dates": ["2027-01-27"]}');
  select brand_bill_id into bill from public.receivings where id = rec;
  perform test.eq('without a total, the bill is our cost: 2 x $80', test.bill_dues(bill), '2027-01-27 160.00');
  rec2 := test.bill_receive(bpo, 'b-2', 'Red Sands', 1, '{"invoice_date": "2026-12-28"}');
  perform test.eq('the same invoice again adds to its bill', (select brand_bill_id from public.receivings where id = rec2), bill);
  perform test.eq('and keeps its due date', test.bill_dues(bill), '2027-01-27 240.00');
  perform public.ov_delete_record('shipment', rec, public.ov_delete_preview('shipment', rec)->>'token');
  perform test.eq('deleting one shipment lowers the bill', test.bill_dues(bill), '2027-01-27 80.00');

  perform test.bill_receive(bpo, 'B-3', 'Peahi', 1, '{"invoice_date": "2026-12-28", "terms": "10th prox"}');
  perform test.eq('unknown terms: no due date, and counted as such',
    (select balance from public.ov_bill_summary() where bucket = 'no_date' and brand = 'Test Maui'), '80.00');
end $$;
rollback;

-- When bills fall due.
begin;
do $$
declare fx jsonb := test.flow_fixture(); b uuid;
begin
  insert into public.brand_bills (store_id, brand_id, invoice_number, invoice_date, amount, amount_printed)
  values ((fx->>'store')::uuid, (fx->>'brand')::uuid, 'D-1', current_date, 60, true) returning id into b;
  perform public.ov_bill_schedule(b, array[current_date - 1, current_date, current_date + 7, current_date + 8, current_date + 30, current_date + 31]);
  perform test.eq('buckets by due date', (select string_agg(bucket, ' ' order by due_date) from public.v_bill_dues where brand_bill_id = b),
    'overdue week week month month later');
end $$;
rollback;

-- Security.
begin;
insert into public.brand_bills (store_id, brand_id, invoice_number, invoice_date, amount, amount_printed)
  select s.id, b.id, 'SEC-1', current_date, 10, true from public.stores s, public.brands b limit 1;
set local session authorization authenticator;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  perform test.eq('store viewer sees no bills', (select count(*) from public.brand_bills), 0::bigint);
  perform test.raises('store viewer cannot mark bills paid',
    'select public.ov_pay_bill_dues(array[gen_random_uuid()], current_date, null)', 'Only the owner');
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
begin
  perform test.eq('staff see bills', (select count(*) from public.brand_bills where invoice_number = 'SEC-1'), 1::bigint);
  perform test.raises('bills are changed only through the functions', 'update public.brand_bills set amount = 1', 'permission denied');
  perform test.raises('the internal helpers are not open to the API', 'select public.ov_bill_schedule(gen_random_uuid(), null)', 'permission denied');
end $$;
rollback;
