-- Adding users from the app (owner, 29 Dec 2026).
-- The owner or partner adds a person, who gets an emailed link to set their own password. The same kind of link
-- replaces a forgotten password. Only the link's hash is kept, so reading this table gives nobody a way in.
alter table public.profiles add column invited_at timestamptz;
comment on column public.profiles.invited_at is 'When the person was added; emptied once they set a password.';

create table public.user_links (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.user_links enable row level security;
alter table public.user_links force row level security;
-- No policies: only the functions below, called with the server's key, reach it.
revoke all on public.user_links from anon, authenticated;

/** Makes the person's link; an earlier one stops working. */
create or replace function public.ov_make_user_link(p_user_id uuid, p_token_hash text, p_days integer) returns void
language sql security definer set search_path = public as $$
  insert into public.user_links (user_id, token_hash, expires_at)
  values (p_user_id, p_token_hash, now() + make_interval(days => p_days))
  on conflict (user_id) do update
    set token_hash = excluded.token_hash, expires_at = excluded.expires_at, created_at = now();
$$;

/** Whose link it is. Nothing once it has expired, been used, or the person's access was removed. */
create or replace function public.ov_user_link(p_token_hash text)
returns table (user_id uuid, email text, full_name text, is_new boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.email, p.full_name, p.invited_at is not null
    from public.user_links l join public.profiles p on p.id = l.user_id
   where l.token_hash = p_token_hash and l.expires_at > now() and p.role <> 'pending'
$$;

/** Uses up the link once the password is saved. */
create or replace function public.ov_use_user_link(p_token_hash text) returns void
language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  delete from public.user_links where token_hash = p_token_hash returning user_id into v_user;
  update public.profiles set invited_at = null, updated_at = now() where id = v_user and invited_at is not null;
end $$;

revoke execute on function public.ov_make_user_link(uuid, text, integer), public.ov_user_link(text),
  public.ov_use_user_link(text) from anon, authenticated, public;
grant execute on function public.ov_make_user_link(uuid, text, integer), public.ov_user_link(text),
  public.ov_use_user_link(text) to service_role;

grant select on public.profiles to service_role; -- the name for the email

-- Someone who can sign in must always be the owner, or nobody could give access back.
create or replace function public.ov_keep_an_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'owner' and old.invited_at is null
     and not exists (select 1 from public.profiles where role = 'owner' and invited_at is null) then
    raise exception 'There must always be an owner who can sign in. Make someone else an owner first.';
  end if;
  return null;
end $$;
revoke execute on function public.ov_keep_an_owner() from anon, authenticated, public;
create trigger keep_an_owner after update of role or delete on public.profiles
  for each row execute function public.ov_keep_an_owner();
