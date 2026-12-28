-- Ordering caps per store and brand (owner, 28 Dec 2026). Uses the made-up fixture from 03: each import puts
-- 15 pieces on the Test Maui PO. Rolled back.
begin;
do $$
declare
  fx jsonb := test.flow_fixture(); acct uuid := (fx->>'acct')::uuid; br uuid := (fx->>'brand')::uuid;
  p uuid[]; u record; c record; i integer; cpo uuid; l uuid;
begin
  for i in 1..5 loop
    cpo := test.flow_import(fx, 'CAP-' || i);
    p[i] := (select id from public.brand_pos where customer_po_id = cpo and brand_id = br);
  end loop;

  perform test.ok('no cap: nothing to check', not exists (select 1 from public.ov_brand_po_caps(p, '2026-12-22')));
  perform public.ov_submit_brand_po(p[1], '2026-12-22');

  perform test.eq('caps are saved', public.ov_save_caps(jsonb_build_array(jsonb_build_object('account_id', acct, 'cap', 30))), 1);
  perform test.eq('an unchanged cap is not a change', public.ov_save_caps(jsonb_build_array(jsonb_build_object('account_id', acct, 'cap', 30))), 0);
  perform test.raises('a negative cap is refused', format('select public.ov_save_caps(%L)', jsonb_build_array(jsonb_build_object('account_id', acct, 'cap', -1))), 'check');

  select * into u from public.ov_cap_usage('2026-12-28') where account_id = acct;
  perform test.ok('15 ordered, 60 waiting, cap 30', (u.order_cap, u.ordered, u.waiting, u.previous) = (30, 15, 60, 0));
  select * into u from public.ov_cap_usage('2027-01-02') where account_id = acct;
  perform test.ok('a new month starts at 0 and shows the last one', (u.ordered, u.previous) = (0, 15));
  perform test.ok('the other brand has its own count', (select ordered = 0 and order_cap is null from public.ov_cap_usage('2026-12-28')
    where store_id = (fx->>'store')::uuid and brand_id = (fx->>'brand2')::uuid));

  perform public.ov_submit_brand_po(p[2], '2026-12-31');
  perform test.eq('exactly at the cap goes through', (select ordered from public.ov_cap_usage('2026-12-28') where account_id = acct), 30);
  select * into c from public.ov_brand_po_caps(array[p[3]], '2026-12-28');
  perform test.ok('the next PO is 15 over', (c.ordered, c.pieces, c.over_by) = (30, 15, 15));
  perform test.raises('and is refused', format('select public.ov_submit_brand_po(%L, %L)', p[3], '2026-12-28'), 'Over the cap by 15');
  perform test.eq('it stays New', (select status from public.brand_pos where id = p[3]), 'new'::public.brand_po_status);
  perform test.eq('a PO already sent is never over', (select over_by from public.ov_brand_po_caps(array[p[2]], '2026-12-28')), 0);

  perform test.raises('an override needs a note', format('select public.ov_allow_over_cap(%L, %L)', p[3], ' '), 'Add a note');
  perform public.ov_allow_over_cap(p[3], 'Brand rep agreed');
  perform public.ov_submit_brand_po(p[3], '2026-12-28');
  perform test.eq('allowed over the cap', (select ordered from public.ov_cap_usage('2026-12-28') where account_id = acct), 45);
  perform test.raises('the override is for that PO only', format('select public.ov_submit_brand_po(%L, %L)', p[4], '2026-12-28'), 'Over the cap by 30');
  perform test.raises('a sent PO cannot be allowed again', format('select public.ov_allow_over_cap(%L, %L)', p[3], 'x'), 'already submitted');

  select id into l from public.brand_po_lines where brand_po_id = p[3] and qty_ordered = 10;
  perform public.ov_set_line_statuses(p[3], jsonb_build_array(jsonb_build_object('brand_po_line_id', l, 'status', 'discontinued')));
  perform test.eq('discontinued pieces come off', (select ordered from public.ov_cap_usage('2026-12-28') where account_id = acct), 35);

  perform public.ov_submit_brand_po(p[4], '2027-01-04');
  perform test.eq('next month has its own room', (select ordered from public.ov_cap_usage('2027-01-31') where account_id = acct), 15);

  update public.company_settings set order_cap_period = 'quarter';
  perform test.ok('quarters', (select (starts_on, ends_on, previous_starts_on) = ('2026-10-01'::date, '2026-12-31'::date, '2026-07-01'::date)
    from public.ov_cap_period('2026-12-28')));
  update public.company_settings set order_cap_period = 'week';
  perform test.ok('weeks start on Monday', (select (starts_on, ends_on) = ('2026-12-28'::date, '2027-01-03'::date) from public.ov_cap_period('2026-12-30')));
  perform test.raises('other periods are refused', 'update public.company_settings set order_cap_period = ''day''', 'check');
end $$;
rollback;
