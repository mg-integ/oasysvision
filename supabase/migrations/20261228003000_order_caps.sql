-- Ordering caps (owner, 28 Dec 2026): how many pieces may be ordered from each store's account with a brand, so
-- ordering stays consistent and nothing raises a red flag at the brand by mistake.
--   The cap counts pieces per period (calendar month unless changed). No cap set = no limit.
--   A brand PO counts from the day it is submitted to the brand. Discontinued and cancelled pieces come off.
--   A PO that would go over is refused when it is submitted, unless someone allows it with a note.

alter table public.store_brand_accounts add column order_cap integer check (order_cap >= 0);
alter table public.company_settings add column order_cap_period text not null default 'month'
  check (order_cap_period in ('week', 'month', 'quarter', 'year'));
alter table public.brand_pos
  add column cap_override_note text check (btrim(cap_override_note) <> ''),
  add column cap_override_by uuid references public.profiles (id) on delete set null,
  add column cap_override_at timestamptz;
create index on public.brand_pos (store_brand_account_id);

-- The period a day falls in, and the one before it.
create or replace function public.ov_cap_period(p_on date)
returns table (period text, starts_on date, ends_on date, previous_starts_on date)
language sql stable security invoker set search_path = public as $$
  select x.period, x.s, (x.s + x.len)::date - 1, (x.s - x.len)::date
    from (select p.period, date_trunc(p.period, p_on::timestamp)::date as s,
                 case p.period when 'quarter' then interval '3 months' else ('1 ' || p.period)::interval end as len
            from (select coalesce((select order_cap_period from public.company_settings limit 1), 'month') as period) p) x
$$;

-- Each brand PO's pieces and the day they were ordered; null while the PO waits to be sent. POs from before
-- uploads, or received without being marked submitted, count on their PO date.
create view public.v_brand_po_pieces with (security_invoker = true) as
select bp.id as brand_po_id, bp.store_brand_account_id,
       coalesce(bp.submitted_on, case when bp.status <> 'new' or bp.brand_discount_pct is null then bp.po_date end) as ordered_on,
       coalesce(sum(l.qty_ordered - l.qty_closed), 0)::integer as pieces
  from public.brand_pos bp left join public.brand_po_lines l on l.brand_po_id = bp.id
 group by bp.id;
grant select on public.v_brand_po_pieces to authenticated;
revoke all on public.v_brand_po_pieces from anon;

-- Every account's cap and what was ordered in the period p_on falls in. Accounts that can't take orders are left
-- out unless they still have orders in it.
create or replace function public.ov_cap_usage(p_on date)
returns table (account_id uuid, store_id uuid, store text, brand_id uuid, brand text, account_number text,
               order_cap integer, ordered integer, waiting integer, previous integer)
language sql stable security invoker set search_path = public as $$
  select a.id, s.id, s.name, b.id, b.name, a.account_number, a.order_cap, u.ordered, u.waiting, u.previous
    from public.store_brand_accounts a
    join public.stores s on s.id = a.store_id
    join public.brands b on b.id = a.brand_id
    cross join public.ov_cap_period(p_on) p
    left join lateral (
      select coalesce(sum(x.pieces) filter (where x.ordered_on between p.starts_on and p.ends_on), 0)::integer as ordered,
             coalesce(sum(x.pieces) filter (where x.ordered_on is null), 0)::integer as waiting,
             coalesce(sum(x.pieces) filter (where x.ordered_on >= p.previous_starts_on and x.ordered_on < p.starts_on), 0)::integer as previous
        from public.v_brand_po_pieces x where x.store_brand_account_id = a.id) u on true
   where (a.active and s.active and b.active) or u.ordered > 0 or u.waiting > 0
   order by s.name, b.name
$$;

-- How brand POs stand against their account's cap if ordered on p_on. "ordered" is the account's other POs in that
-- period; over_by is 0 when the PO fits, has no cap, or was already ordered.
create or replace function public.ov_brand_po_caps(p_ids uuid[], p_on date)
returns table (brand_po_id uuid, order_cap integer, pieces integer, ordered integer, over_by integer, override_note text)
language sql stable security invoker set search_path = public as $$
  select bp.id, a.order_cap, me.pieces, o.ordered,
         case when me.ordered_on is null and me.pieces > 0 then greatest(0, o.ordered + me.pieces - a.order_cap) else 0 end,
         bp.cap_override_note
    from public.brand_pos bp
    join public.v_brand_po_pieces me on me.brand_po_id = bp.id
    join public.store_brand_accounts a on a.id = bp.store_brand_account_id
    cross join public.ov_cap_period(p_on) p
    cross join lateral (
      select coalesce(sum(x.pieces), 0)::integer as ordered from public.v_brand_po_pieces x
       where x.store_brand_account_id = bp.store_brand_account_id and x.brand_po_id <> bp.id
         and x.ordered_on between p.starts_on and p.ends_on) o
   where bp.id = any(p_ids) and a.order_cap is not null
$$;

-- Lets one brand PO go over the cap. The note, who and when stay on the PO.
create or replace function public.ov_allow_over_cap(p_brand_po_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.ov_require_internal();
  if coalesce(btrim(p_note), '') = '' then raise exception 'Add a note saying why this PO may go over the cap'; end if;
  update public.brand_pos set cap_override_note = btrim(p_note), cap_override_by = auth.uid(), cap_override_at = now()
   where id = p_brand_po_id and submitted_on is null;
  if not found then raise exception 'That brand PO is already submitted'; end if;
end $$;

-- Same as before, plus the cap.
create or replace function public.ov_submit_brand_po(p_brand_po_id uuid, p_submitted_on date)
returns void language plpgsql security definer set search_path = public as $$
declare v_on date := coalesce(p_submitted_on, current_date); c record;
begin
  perform public.ov_require_internal();
  -- One submit at a time per account, so two POs can't both take the last pieces.
  perform 1 from public.store_brand_accounts
    where id = (select store_brand_account_id from public.brand_pos where id = p_brand_po_id) for update;
  select * into c from public.ov_brand_po_caps(array[p_brand_po_id], v_on);
  if c.over_by > 0 and c.override_note is null then
    raise exception 'Over the cap by %: % already ordered plus % on this PO, and the cap is %.', c.over_by, c.ordered, c.pieces, c.order_cap;
  end if;
  update public.brand_pos set submitted_on = v_on where id = p_brand_po_id and submitted_on is null;
  if not found then raise exception 'That brand PO is already submitted'; end if;
  perform public.ov_refresh_brand_po_status(p_brand_po_id);
end $$;

-- p_caps: [{"account_id": uuid, "cap": 200 | null}, ...]. Row-level security decides who may. Returns how many changed.
create or replace function public.ov_save_caps(p_caps jsonb) returns integer
language plpgsql security invoker set search_path = public as $$
declare v_n integer;
begin
  update public.store_brand_accounts a set order_cap = x.cap
    from jsonb_to_recordset(p_caps) as x(account_id uuid, cap integer)
   where a.id = x.account_id and a.order_cap is distinct from x.cap;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke execute on function public.ov_cap_period(date), public.ov_cap_usage(date), public.ov_brand_po_caps(uuid[], date),
  public.ov_allow_over_cap(uuid, text), public.ov_save_caps(jsonb) from anon, public;
grant execute on function public.ov_cap_period(date), public.ov_cap_usage(date), public.ov_brand_po_caps(uuid[], date),
  public.ov_allow_over_cap(uuid, text), public.ov_save_caps(jsonb) to authenticated;
