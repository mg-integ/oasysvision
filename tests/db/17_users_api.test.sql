-- Users and their links (owner, 29 Dec 2026). Runs as the API login; each block is rolled back.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  perform test.raises('the last owner can''t give up the role',
    $q$update public.profiles set role = 'staff' where id = auth.uid()$q$, 'always be an owner');
  update public.profiles set role = 'owner', invited_at = now() where id = '00000000-0000-0000-0000-00000000000d';
  perform test.raises('an owner who never signed in doesn''t count',
    $q$update public.profiles set role = 'staff' where id = auth.uid()$q$, 'always be an owner');
  update public.profiles set invited_at = null where id = '00000000-0000-0000-0000-00000000000d';
  update public.profiles set role = 'staff' where id = auth.uid();
  perform test.eq('with a second owner, the first can step down', public.ov_current_role()::text, 'staff');
  perform test.raises('nobody signed in can read links', 'select 1 from public.user_links', 'permission denied');
  perform test.raises('nobody signed in can make a link',
    $q$select public.ov_make_user_link(auth.uid(), 'x', 7)$q$, 'permission denied');
end $$;
rollback;

begin;
set local role anon;
do $$
begin
  perform public.ov_user_link('x');
  raise exception 'FAIL: signed-out visitor called ov_user_link directly';
exception when insufficient_privilege then raise notice 'ok - signed-out visitors can''t look up links';
end $$;
rollback;

begin;
set local role service_role;
do $$
declare staff uuid := '00000000-0000-0000-0000-00000000000b'; nobody uuid := '00000000-0000-0000-0000-00000000000d';
begin
  perform public.ov_make_user_link(staff, 'one', 7);
  perform public.ov_make_user_link(staff, 'two', 7);
  if exists (select 1 from public.ov_user_link('one')) then raise exception 'FAIL: the earlier link still works'; end if;
  if (select user_id from public.ov_user_link('two')) is distinct from staff then raise exception 'FAIL: new link'; end if;
  perform public.ov_use_user_link('two');
  if exists (select 1 from public.ov_user_link('two')) then raise exception 'FAIL: a used link still works'; end if;
  perform public.ov_make_user_link(staff, 'old', -1);
  if exists (select 1 from public.ov_user_link('old')) then raise exception 'FAIL: an expired link works'; end if;
  perform public.ov_make_user_link(nobody, 'gone', 7);
  if exists (select 1 from public.ov_user_link('gone')) then raise exception 'FAIL: a link works without access'; end if;
  raise notice 'ok - links work once, until they expire, are replaced or access is removed';
end $$;
rollback;
