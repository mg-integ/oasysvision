-- Test helpers (test schema only).
create schema if not exists test;
create or replace function test.eq(p_label text, p_actual anyelement, p_expected anyelement) returns void
language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'ok - %', p_label;
end $$;
create or replace function test.ok(p_label text, p_condition boolean) returns void
language plpgsql as $$
begin
  if p_condition is not true then raise exception 'FAIL: %', p_label; end if;
  raise notice 'ok - %', p_label;
end $$;
-- Runs a statement and passes only if it raises an error containing p_message.
create or replace function test.raises(p_label text, p_sql text, p_message text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_message in sqlerrm) > 0 then
      raise notice 'ok - % (refused: %)', p_label, sqlerrm;
      return;
    end if;
    raise exception 'FAIL: % (wrong error: %)', p_label, sqlerrm;
  end;
  raise exception 'FAIL: % (no error raised)', p_label;
end $$;
grant usage on schema test to authenticated;
grant execute on all functions in schema test to authenticated;

-- Test logins (test database only).
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'owner@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'staff@test.local'),
  ('00000000-0000-0000-0000-00000000000c', 'store@test.local'),
  ('00000000-0000-0000-0000-00000000000d', 'pending@test.local');
update public.profiles set role = 'owner' where id = '00000000-0000-0000-0000-00000000000a';
update public.profiles set role = 'staff' where id = '00000000-0000-0000-0000-00000000000b';
update public.profiles set role = 'store_viewer' where id = '00000000-0000-0000-0000-00000000000c';
insert into public.user_store_access (user_id, store_id)
select '00000000-0000-0000-0000-00000000000c', id from public.stores where name = 'My Glasses Guy';
