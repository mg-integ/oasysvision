-- Brand PO confirmations, receiving without an invoice number, and taking received frames back (owner, 28 Dec 2026).
--   Confirmed: the brand accepted the PO. Lines nobody has marked yet become In stock; Backordered and
--   Discontinued lines keep their status.
--   Back order means a line marked Backordered. Before, every frame still to arrive was counted.
--   A receiving needs the brand invoice's number or its file, not both.
--   Received frames can be put back as if they never arrived, until they are invoiced.

-- Not used in this migration: a new enum value can't be used in the transaction that adds it.
alter type public.brand_po_status add value if not exists 'confirmed' after 'submitted';

alter table public.brand_pos add column confirmed_on date;
alter table public.receivings
  alter column brand_invoice_number drop not null,
  add constraint receivings_invoice_number_or_file check (brand_invoice_number is not null or document_id is not null);
-- The line's status before its first frames arrived, so taking them back can restore it.
alter table public.receiving_lines add column prior_status public.line_status;

-- As before, with Confirmed between Submitted and Partially shipped.
create or replace function public.ov_refresh_brand_po_status(p_brand_po_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_status public.brand_po_status; v_submitted boolean; v_confirmed boolean;
begin
  select submitted_on is not null, confirmed_on is not null into v_submitted, v_confirmed
    from public.brand_pos where id = p_brand_po_id;
  select case
           when bool_and(qty_received + qty_closed = qty_ordered) and sum(qty_received) > 0 then 'shipped'
           when bool_and(qty_received + qty_closed = qty_ordered) then 'closed'
           when sum(qty_received) > 0 then 'partially_shipped'
           when v_confirmed then 'confirmed'
           when v_submitted then 'submitted'
           else 'new'
         end::public.brand_po_status
    into v_status
    from public.brand_po_lines where brand_po_id = p_brand_po_id;
  update public.brand_pos set status = v_status where id = p_brand_po_id and status is distinct from v_status;
end $$;

-- A PO confirmed without being marked submitted was sent, so it is submitted too, under the same ordering cap.
create or replace function public.ov_confirm_brand_po(p_brand_po_id uuid, p_confirmed_on date)
returns void language plpgsql security definer set search_path = public as $$
declare v public.brand_pos;
begin
  perform public.ov_require_internal();
  if exists (select 1 from public.brand_pos where id = p_brand_po_id and submitted_on is null) then
    perform public.ov_submit_brand_po(p_brand_po_id, p_confirmed_on);
  end if;
  select * into v from public.brand_pos where id = p_brand_po_id for update;
  if not found then raise exception 'Brand PO not found'; end if;
  if v.confirmed_on is not null then raise exception 'That brand PO is already confirmed'; end if;
  update public.brand_pos set confirmed_on = coalesce(p_confirmed_on, current_date)
   where id = p_brand_po_id;
  update public.brand_po_lines set line_status = 'in_stock'
   where brand_po_id = p_brand_po_id and line_status = 'pending' and qty_received + qty_closed < qty_ordered;
  perform public.ov_refresh_brand_po_status(p_brand_po_id);
end $$;

-- As before, but the invoice number may be left out when its file is uploaded, and the line's earlier status is kept.
create or replace function public.ov_receive_and_ship(
  p_brand_po_id uuid, p_received_on date, p_brand_invoice_number text, p_document_id uuid,
  p_carrier text, p_tracking_number text, p_notes text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_bpo public.brand_pos;
  v_id uuid;
  v jsonb;
  v_count integer := 0;
  v_list numeric;
  v_net numeric;
  v_qty integer;
begin
  perform public.ov_require_internal();
  select * into v_bpo from public.brand_pos where id = p_brand_po_id;
  if not found then raise exception 'Brand PO not found'; end if;
  if v_bpo.brand_discount_pct is null then raise exception 'Set the brand discount for this PO first'; end if;
  if coalesce(btrim(p_brand_invoice_number), '') = '' and p_document_id is null then
    raise exception 'Upload the brand invoice or enter its number';
  end if;

  insert into public.receivings (brand_po_id, received_on, brand_invoice_number, document_id, notes)
  values (p_brand_po_id, p_received_on, nullif(btrim(p_brand_invoice_number), ''), p_document_id, p_notes)
  returning id into v_id;

  for v in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    v_qty := coalesce((v->>'quantity')::integer, 0);
    if v_qty <= 0 then continue; end if;
    v_list := nullif(v->>'list_cost', '')::numeric;
    if v_list is null or v_list < 0 then
      raise exception 'Enter the brand invoice price for every item received';
    end if;
    v_net := nullif(replace(v->>'net_amount', ',', ''), '')::numeric;
    insert into public.receiving_lines (receiving_id, brand_po_line_id, quantity, list_cost, net_unit_cost, net_amount, prior_status)
    values (v_id, (v->>'brand_po_line_id')::uuid, v_qty, v_list,
            case when v_net is not null then round(v_net / v_qty, 4) else public.ov_our_cost(v_list, v_bpo.brand_discount_pct) end,
            v_net,
            (select line_status from public.brand_po_lines where id = (v->>'brand_po_line_id')::uuid and qty_received = 0));
    -- Something arrived, so it was in stock; the rest may be on back order.
    update public.brand_po_lines set line_status =
             case when coalesce((v->>'backordered')::boolean, false) and qty_received + qty_closed < qty_ordered
                  then 'backordered'::public.line_status else 'in_stock'::public.line_status end
     where id = (v->>'brand_po_line_id')::uuid and line_status <> 'discontinued';
    -- Remember the brand's product codes for this frame, so the next invoice matches by itself.
    if jsonb_typeof(v->'codes') = 'array' then
      update public.frames f
         set brand_codes = (select array(select distinct c from unnest(f.brand_codes || array(
                              select upper(btrim(x)) from jsonb_array_elements_text(v->'codes') x where btrim(x) <> '')) c order by c))
       where f.id = (select frame_id from public.brand_po_lines where id = (v->>'brand_po_line_id')::uuid);
    end if;
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'Check off or scan at least one item'; end if;

  insert into public.shipments (receiving_id, shipped_on, carrier, tracking_number)
  values (v_id, p_received_on, nullif(btrim(p_carrier), ''), nullif(btrim(p_tracking_number), ''));
  return v_id;
end $$;

-- When a line's first receipt is deleted (here or with its whole shipment) and nothing else of it has arrived,
-- the line goes back to the status it had. On a PO confirmed since, "not confirmed" becomes In stock.
create or replace function public.ov_restore_line_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.prior_status is not null then
    update public.brand_po_lines l
       set line_status = case when old.prior_status = 'pending' and p.confirmed_on is not null
                              then 'in_stock'::public.line_status else old.prior_status end
      from public.brand_pos p
     where l.id = old.brand_po_line_id and p.id = l.brand_po_id and l.qty_received = 0;
  end if;
  return null;
end $$;
create trigger restore_line_status after delete on public.receiving_lines
  for each row execute function public.ov_restore_line_status();

-- Takes received frames back, as if they never arrived: they are open on the brand PO again. A receiving left
-- with no frames goes too, with its uploaded file if nothing else uses it. Invoiced frames are refused. Deleted
-- rows stay in audit_log. Returns how many frames were taken back.
create or replace function public.ov_undo_receiving(p_receiving_line_ids uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_recs uuid[]; v_pos uuid[]; v_docs uuid[]; v_invoices text; v_frames integer; r record;
begin
  perform public.ov_require_admin();
  v_ids := array(select distinct x from unnest(p_receiving_line_ids) x where x is not null);
  if cardinality(v_ids) = 0 then raise exception 'Select at least one received item'; end if;
  v_recs := array(select distinct receiving_id from public.receiving_lines where id = any(v_ids));
  v_pos := array(select distinct brand_po_id from public.receivings where id = any(v_recs));
  -- Same order as ov_delete_record. Holding the receivings also keeps them from being invoiced meanwhile.
  perform 1 from public.brand_pos where id = any(v_pos) order by id for update;
  perform 1 from public.receivings where id = any(v_recs) order by id for update;
  if (select count(*) from public.receiving_lines where id = any(v_ids)) <> cardinality(v_ids) then
    raise exception 'Some of these items were already moved back. Check the list and try again.';
  end if;
  select string_agg(invoice_number, ', ' order by invoice_number) into v_invoices
    from public.customer_invoices where receiving_id = any(v_recs);
  if v_invoices is not null then
    raise exception 'Already invoiced on %. Delete that invoice first, then move the items back.', v_invoices;
  end if;

  perform set_config('ov.deleting', 'on', true);
  select sum(quantity) into v_frames from public.receiving_lines where id = any(v_ids);
  for r in select brand_po_line_id, sum(quantity)::integer as qty from public.receiving_lines
            where id = any(v_ids) group by brand_po_line_id loop
    update public.brand_po_lines set qty_received = qty_received - r.qty,
           -- A discontinued line had its open frames closed; the ones coming back need a fresh answer.
           line_status = case when line_status = 'discontinued' then 'pending'::public.line_status else line_status end
     where id = r.brand_po_line_id;
  end loop;
  delete from public.receiving_lines where id = any(v_ids);

  v_recs := array(select id from public.receivings x where id = any(v_recs)
                   and not exists (select 1 from public.receiving_lines where receiving_id = x.id));
  v_docs := array(select document_id from public.receivings where id = any(v_recs) and document_id is not null);
  delete from public.shipments where receiving_id = any(v_recs);
  delete from public.receivings where id = any(v_recs);
  delete from public.documents d where d.id = any(v_docs)
     and not exists (select 1 from public.receivings where document_id = d.id)
     and not exists (select 1 from public.customer_pos where document_id = d.id);
  perform public.ov_refresh_brand_po_status(x) from unnest(v_pos) x;
  perform set_config('ov.deleting', '', true);
  return v_frames;
end $$;

-- Two columns added at the end: confirmed_on and qty_on_back_order.
create or replace view public.v_brand_pos with (security_invoker = true) as
select bp.id, bp.our_po_number, bp.store_po_number, bp.po_date, bp.status, bp.notes,
       bp.customer_po_id, cp.po_number as customer_po_number, c.company_name as customer,
       bp.store_id, s.name as store, bp.brand_id, b.name as brand, a.account_number,
       coalesce(sum(l.qty_ordered), 0) as qty_ordered, coalesce(sum(l.qty_received), 0) as qty_received,
       coalesce(sum(l.qty_ordered - l.qty_received - l.qty_closed), 0) as qty_back_ordered,
       round(coalesce(sum(l.net_unit_cost * l.qty_ordered), 0), 2)::text as store_cost,
       bool_or(l.discount_overridden) as has_override,
       bp.brand_discount_pct::text as brand_discount_pct, bp.customer_discount_pct::text as customer_discount_pct,
       bp.profit_type, bp.profit_value::text as profit_value, bp.file_name, bp.submitted_on,
       count(*) filter (where l.line_status = 'backordered' and l.qty_ordered > l.qty_received + l.qty_closed) as lines_backordered,
       bp.confirmed_on,
       coalesce(sum(l.qty_ordered - l.qty_received - l.qty_closed)
                filter (where l.line_status = 'backordered' or bp.brand_discount_pct is null), 0) as qty_on_back_order
  from public.brand_pos bp
  join public.customer_pos cp on cp.id = bp.customer_po_id
  join public.customers c on c.id = cp.customer_id
  join public.stores s on s.id = bp.store_id
  join public.brands b on b.id = bp.brand_id
  join public.store_brand_accounts a on a.id = bp.store_brand_account_id
  left join public.brand_po_lines l on l.brand_po_id = bp.id
 group by bp.id, cp.po_number, c.company_name, s.name, b.name, a.account_number;

-- Only lines marked Backordered. POs typed in by hand (no brand discount) have no line statuses to go by, so
-- everything still open on them counts, as before.
create or replace view public.v_back_orders with (security_invoker = true) as
select l.id as brand_po_line_id, bp.id as brand_po_id, bp.our_po_number, bp.store_po_number, bp.po_date,
       current_date - bp.po_date as age_days,
       b.name as brand, s.name as store, a.account_number,
       cp.id as customer_po_id, cp.po_number as customer_po_number, c.company_name as customer,
       concat_ws(' ', f.model, f.color, f.size) as frame, f.upc,
       l.qty_ordered, l.qty_received, l.qty_closed,
       l.qty_ordered - l.qty_received - l.qty_closed as qty_open,
       l.line_status
  from public.brand_po_lines l
  join public.brand_pos bp on bp.id = l.brand_po_id
  join public.brands b on b.id = bp.brand_id
  join public.stores s on s.id = bp.store_id
  join public.store_brand_accounts a on a.id = bp.store_brand_account_id
  join public.customer_pos cp on cp.id = bp.customer_po_id
  join public.customers c on c.id = cp.customer_id
  join public.frames f on f.id = l.frame_id
 where l.qty_ordered - l.qty_received - l.qty_closed > 0
   and (l.line_status = 'backordered'
        or (bp.brand_discount_pct is null
            and (bp.submitted_on is not null or bp.store_po_number is not null or l.list_cost is not null)));

revoke execute on function public.ov_restore_line_status() from anon, public, authenticated;
revoke execute on function public.ov_confirm_brand_po(uuid, date), public.ov_undo_receiving(uuid[]) from anon, public;
grant execute on function public.ov_confirm_brand_po(uuid, date), public.ov_undo_receiving(uuid[]) to authenticated;
