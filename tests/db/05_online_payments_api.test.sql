-- Runs as the API login. Signed-in and signed-out users can't touch the pay functions; the server key can.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
begin
  perform test.ok('staff see pay links', (select count(*) from public.invoice_pay_links) > 0);
  perform test.raises('staff can''t record a Stripe payment',
    $q$select public.ov_update_online_payment(gen_random_uuid(), 'pi', 'succeeded', null, null)$q$, 'permission denied');
  perform test.raises('staff can''t add online payments', $q$delete from public.online_payments$q$, 'permission denied');
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  perform test.eq('store viewer sees no pay links', (select count(*) from public.invoice_pay_links), 0::bigint);
end $$;
rollback;

begin;
set local role anon;
do $$
begin
  begin
    perform public.ov_pay_page('x');
    raise exception 'FAIL: signed-out visitor called ov_pay_page directly';
  exception when insufficient_privilege then raise notice 'ok - signed-out visitors can''t call the pay functions';
  end;
  begin
    perform 1 from public.invoice_pay_links;
    raise exception 'FAIL: signed-out visitor read pay links';
  exception when insufficient_privilege then raise notice 'ok - signed-out visitors can''t list pay links';
  end;
end $$;
rollback;

begin;
set local role service_role;
do $$
begin
  if public.ov_pay_page('x') is not null then raise exception 'FAIL: unknown link'; end if;
  raise notice 'ok - the server key can call the pay functions';
end $$;
rollback;
