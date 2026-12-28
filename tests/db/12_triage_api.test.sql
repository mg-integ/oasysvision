-- Who may use triage, as the API's own database role. Rolled back.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare a uuid; r record; ids uuid[];
begin
  select id into a from public.store_brand_accounts limit 1;
  select * into r from public.ov_receive_with_triage(null, a, '2026-12-28', 'API-1', null, null, null, null, null,
    '{"invoice_date": "2026-12-28"}', '[{"code": "A1", "quantity": 1, "list_cost": "10"}]');
  ids := array(select id from public.v_triage_lines where triage_number = r.triage_number);
  perform test.eq('staff put an item in triage', cardinality(ids), 1);
  perform test.eq('and close it', public.ov_close_triage_lines(ids, true), 1);
  perform test.raises('but can''t delete it', format('select public.ov_delete_triage_lines(%L)', ids), 'Only the owner or partner');
  perform test.raises('nor write the table directly', 'delete from public.triage_lines', 'permission denied');
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  perform test.eq('a store login sees nothing in triage', (select count(*) from public.v_triage_lines), 0::bigint);
  perform test.raises('and can''t change it', 'select public.ov_save_triage_lines(''[]'')', '');
end $$;
rollback;
