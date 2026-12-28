-- Who may see and set ordering caps, as the API's own database role. Rolled back.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare a uuid;
begin
  select account_id into a from public.ov_cap_usage('2026-12-28') limit 1;
  perform test.eq('staff set a cap', public.ov_save_caps(jsonb_build_array(jsonb_build_object('account_id', a, 'cap', 5))), 1);
  update public.company_settings set order_cap_period = 'year';
  perform test.eq('staff cannot change the period', (select period from public.ov_cap_period('2026-12-28')), 'month');
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  perform test.eq('a store login sees no caps', (select count(*) from public.ov_cap_usage('2026-12-28')), 0::bigint);
  perform test.raises('and cannot allow a PO over', format('select public.ov_allow_over_cap(%L, %L)', gen_random_uuid(), 'x'), '');
end $$;
rollback;
