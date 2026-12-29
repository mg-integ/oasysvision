-- Deleting orders and their paperwork (owner, 25 Dec 2026). Replaces the older rule that issued invoices,
-- shipments and payments could only be corrected, never removed.
--   A record takes what was made from it: customer PO -> brand POs -> shipments -> invoices -> credit notes.
--   Money stops a delete: a customer payment or a store payout on any of those must be deleted first, on its own.
--   Only the owner and partner can delete. Deleted rows stay in audit_log (old_data).
-- The history triggers still refuse every other change; they let a delete through only while
-- ov_delete_record() is running. Nothing else can delete: there are no delete policies on these tables.

create or replace function public.ov_deleting() returns boolean
language sql stable as $$
  select coalesce(current_setting('ov.deleting', true), '') = 'on'
$$;

create or replace function public.ov_block_change() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and public.ov_deleting() then return old; end if;
  raise exception '% records cannot be changed or deleted; record a correction instead', tg_table_name;
end $$;

create or replace function public.ov_lock_invoice() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if public.ov_deleting() then return old; end if;
    raise exception 'Issued invoices cannot be deleted; issue a credit note';
  end if;
  -- Totals are filled in by ov_create_invoice in the same transaction that creates the invoice.
  if (to_jsonb(new) - 'status' - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     <> (to_jsonb(old) - 'status' - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     or (old.created_at <> now()
         and (new.subtotal, new.tax_amount, new.total) is distinct from (old.subtotal, old.tax_amount, old.total)) then
    raise exception 'Issued invoices cannot be changed; issue a credit note';
  end if;
  return new;
end $$;

create or replace function public.ov_lock_credit_note() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if public.ov_deleting() then return old; end if;
    raise exception 'Credit notes cannot be deleted';
  end if;
  if (to_jsonb(new) - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     <> (to_jsonb(old) - 'updated_at' - 'subtotal' - 'tax_amount' - 'total')
     or (old.created_at <> now()
         and (new.subtotal, new.tax_amount, new.total) is distinct from (old.subtotal, old.tax_amount, old.total)) then
    raise exception 'Credit notes cannot be changed';
  end if;
  return new;
end $$;

create or replace function public.ov_require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if session_user = 'authenticator' and not public.ov_is_admin() then
    raise exception 'Only the owner or partner can delete records' using errcode = '42501';
  end if;
end $$;

-- The records that go when this one is deleted, itself included.
create or replace function public.ov_delete_scope(
  p_kind text, p_id uuid, out bpos uuid[], out recs uuid[], out invs uuid[], out cns uuid[])
language plpgsql stable security definer set search_path = public as $$
begin
  bpos := array(select id from public.brand_pos
                 where (p_kind = 'customer_po' and customer_po_id = p_id) or (p_kind = 'brand_po' and id = p_id));
  recs := array(select id from public.receivings
                 where brand_po_id = any(bpos) or (p_kind = 'shipment' and id = p_id));
  invs := array(select id from public.customer_invoices
                 where receiving_id = any(recs) or (p_kind = 'customer_po' and customer_po_id = p_id)
                    or (p_kind = 'invoice' and id = p_id));
  cns := array(select id from public.credit_notes
                where invoice_id = any(invs) or (p_kind = 'credit_note' and id = p_id));
end $$;

-- What a delete would do, for the confirmation. Kinds: customer_po, brand_po, shipment, invoice, credit_note,
-- payment, payout.
--   removes:  the other records that go with it
--   blockers: payments and payouts that must be deleted first
--   touches:  for a payment, the invoices it was applied to; for a payout, how many lines become unpaid
--   token:    fingerprint of the above; ov_delete_record refuses if anything changed since it was shown
create or replace function public.ov_delete_preview(p_kind text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s record; v_found boolean; v_removes jsonb; v_blockers jsonb; v_touches jsonb := '[]'; v jsonb;
begin
  perform public.ov_require_internal();
  v_found := case p_kind
    when 'customer_po' then exists (select 1 from public.customer_pos where id = p_id)
    when 'brand_po' then exists (select 1 from public.brand_pos where id = p_id)
    when 'shipment' then exists (select 1 from public.receivings where id = p_id)
    when 'invoice' then exists (select 1 from public.customer_invoices where id = p_id)
    when 'credit_note' then exists (select 1 from public.credit_notes where id = p_id)
    when 'payment' then exists (select 1 from public.customer_payments where id = p_id)
    when 'payout' then exists (select 1 from public.store_payouts where id = p_id)
    else false end;
  if not v_found then raise exception 'That record is already gone'; end if;

  select * into s from public.ov_delete_scope(p_kind, p_id);

  select coalesce(jsonb_agg(x.j order by x.o, x.j->>'name', x.j->>'id'), '[]') into v_removes from (
    select 1 as o, jsonb_build_object('kind', 'brand_po', 'id', bp.id, 'name', bp.our_po_number, 'detail', b.name) as j
      from public.brand_pos bp join public.brands b on b.id = bp.brand_id where bp.id = any(s.bpos)
    union all
    select 2, jsonb_build_object('kind', 'shipment', 'id', r.id, 'name', r.brand_invoice_number, 'date', r.received_on,
                                 'frames', (select coalesce(sum(quantity), 0) from public.receiving_lines where receiving_id = r.id))
      from public.receivings r where r.id = any(s.recs)
    union all
    select 3, jsonb_build_object('kind', 'invoice', 'id', i.id, 'name', i.invoice_number, 'amount', i.total::text)
      from public.customer_invoices i where i.id = any(s.invs)
    union all
    select 4, jsonb_build_object('kind', 'credit_note', 'id', c.id, 'name', c.credit_number, 'amount', c.total::text)
      from public.credit_notes c where c.id = any(s.cns)
  ) x where (x.j->>'id')::uuid <> p_id;

  select coalesce(jsonb_agg(x.j order by x.j->>'kind', x.j->>'date', x.j->>'id'), '[]') into v_blockers from (
    select jsonb_build_object('kind', 'payment', 'id', p.id, 'date', p.received_on, 'amount', p.amount::text,
                              'invoice_id', i.id, 'invoice', i.invoice_number) as j
      from public.customer_payment_allocations a
      join public.customer_payments p on p.id = a.payment_id
      join public.customer_invoices i on i.id = a.invoice_id
     where a.invoice_id = any(s.invs)
    union all
    select distinct jsonb_build_object('kind', 'payout', 'id', sp.id, 'date', sp.paid_on, 'amount', sp.amount::text,
                                       'store', st.name)
      from public.store_payout_allocations a
      join public.profit_lines pl on pl.id = a.profit_line_id
      join public.store_payouts sp on sp.id = a.store_payout_id
      join public.stores st on st.id = sp.store_id
     where pl.invoice_id = any(s.invs)
        or pl.credit_note_line_id in (select id from public.credit_note_lines where credit_note_id = any(s.cns))
  ) x;

  if p_kind = 'payment' then
    select coalesce(jsonb_agg(jsonb_build_object('name', i.invoice_number, 'amount', a.amount::text)
                              order by i.invoice_number), '[]') into v_touches
      from public.customer_payment_allocations a join public.customer_invoices i on i.id = a.invoice_id
     where a.payment_id = p_id;
  elsif p_kind = 'payout' then
    select jsonb_build_array(jsonb_build_object('lines', count(*))) into v_touches
      from public.store_payout_allocations where store_payout_id = p_id;
  end if;

  v := jsonb_build_object('removes', v_removes, 'blockers', v_blockers, 'touches', v_touches);
  return v || jsonb_build_object('token', md5(v::text));
end $$;

create or replace function public.ov_delete_record(p_kind text, p_id uuid, p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare s record; v jsonb; v_docs uuid[]; v_paid uuid[]; v_invoice uuid; r record;
begin
  perform public.ov_require_admin();
  -- Hold the records first, so nothing can be added to them between the check and the delete.
  perform 1 from public.customer_pos where p_kind = 'customer_po' and id = p_id for update;
  select * into s from public.ov_delete_scope(p_kind, p_id);
  perform 1 from public.brand_pos where id = any(s.bpos) order by id for update;
  select * into s from public.ov_delete_scope(p_kind, p_id);
  perform 1 from public.receivings where id = any(s.recs) order by id for update;
  select * into s from public.ov_delete_scope(p_kind, p_id);
  perform 1 from public.customer_invoices where id = any(s.invs) order by id for update;
  select * into s from public.ov_delete_scope(p_kind, p_id);

  v := public.ov_delete_preview(p_kind, p_id);
  if jsonb_array_length(v->'blockers') > 0 then
    raise exception 'Delete the payments or payouts recorded on this first';
  end if;
  if v->>'token' is distinct from p_token then
    raise exception 'This changed since you opened it. Check what will be deleted and try again.';
  end if;

  perform set_config('ov.deleting', 'on', true);

  if p_kind = 'payment' then
    v_paid := array(select invoice_id from public.customer_payment_allocations where payment_id = p_id);
    delete from public.customer_payment_allocations where payment_id = p_id;
    delete from public.customer_payments where id = p_id;
    perform public.ov_refresh_invoice_status(x) from unnest(v_paid) x;
  elsif p_kind = 'payout' then
    delete from public.store_payout_allocations where store_payout_id = p_id;
    delete from public.store_payouts where id = p_id;
  else
    select invoice_id into v_invoice from public.credit_notes where p_kind = 'credit_note' and id = p_id;
    v_docs := array(select document_id from public.receivings where id = any(s.recs) and document_id is not null
                    union select document_id from public.customer_pos
                           where p_kind = 'customer_po' and id = p_id and document_id is not null);

    delete from public.profit_lines where invoice_id = any(s.invs)
        or credit_note_line_id in (select id from public.credit_note_lines where credit_note_id = any(s.cns));
    delete from public.credit_note_lines where credit_note_id = any(s.cns);
    delete from public.credit_notes where id = any(s.cns);
    delete from public.customer_invoice_lines where invoice_id = any(s.invs);
    delete from public.customer_invoices where id = any(s.invs);

    -- Frames on a deleted shipment are open again on their brand PO.
    for r in select brand_po_line_id, sum(quantity)::integer as qty from public.receiving_lines
              where receiving_id = any(s.recs) group by brand_po_line_id loop
      update public.brand_po_lines set qty_received = qty_received - r.qty,
             -- A discontinued line had its open frames closed; the ones coming back need a fresh answer.
             line_status = case when line_status = 'discontinued' then 'pending'::public.line_status else line_status end
       where id = r.brand_po_line_id;
    end loop;
    delete from public.receiving_lines where receiving_id = any(s.recs);
    delete from public.shipments where receiving_id = any(s.recs);
    for r in delete from public.receivings where id = any(s.recs) returning brand_po_id loop
      perform public.ov_refresh_brand_po_status(r.brand_po_id);
    end loop;

    delete from public.back_order_closures where brand_po_line_id in
      (select id from public.brand_po_lines where brand_po_id = any(s.bpos));
    delete from public.brand_po_lines where brand_po_id = any(s.bpos);
    delete from public.brand_pos where id = any(s.bpos);
    if p_kind = 'customer_po' then
      delete from public.customer_po_lines where customer_po_id = p_id;
      delete from public.customer_pos where id = p_id;
    end if;
    -- The uploaded files go too, unless another record still uses them.
    delete from public.documents d where d.id = any(v_docs)
       and not exists (select 1 from public.receivings where document_id = d.id)
       and not exists (select 1 from public.customer_pos where document_id = d.id);
    if v_invoice is not null then perform public.ov_refresh_invoice_status(v_invoice); end if;
  end if;

  perform set_config('ov.deleting', '', true);
end $$;

-- Makes brand POs for a customer PO's frames that are not on one, e.g. after a brand PO was deleted. Same
-- terms as the upload: the store's discounts and the brand's profit as they are now. Returns how many were made.
create or replace function public.ov_create_missing_brand_pos(p_customer_po_id uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare v_cpo public.customer_pos; g record; v_acct public.store_brand_accounts; v_b public.brands; v_bpo uuid; v_n integer := 0;
begin
  perform public.ov_require_internal();
  select * into v_cpo from public.customer_pos where id = p_customer_po_id for update;
  if not found then raise exception 'Customer PO not found'; end if;
  for g in
    select distinct l.store_id, f.brand_id from public.customer_po_lines l join public.frames f on f.id = l.frame_id
     where l.customer_po_id = p_customer_po_id
       and not exists (select 1 from public.brand_po_lines b where b.customer_po_line_id = l.id)
  loop
    select * into v_b from public.brands where id = g.brand_id;
    select * into v_acct from public.store_brand_accounts
     where store_id = g.store_id and brand_id = g.brand_id and active;
    if not found then
      raise exception 'The store has no account with %. Add it on the store''s page first.', v_b.name;
    end if;
    insert into public.brand_pos (our_po_number, customer_po_id, store_brand_account_id, store_id, brand_id,
                                  po_date, brand_discount_pct, customer_discount_pct, profit_type, profit_value)
    values (public.ov_next_number('brand_po'), p_customer_po_id, v_acct.id, g.store_id, g.brand_id, v_cpo.po_date,
            v_acct.brand_discount_pct, v_acct.customer_discount_pct, v_b.profit_type, v_b.profit_value)
    returning id into v_bpo;
    update public.brand_pos set file_name = our_po_number || '.' || v_acct.po_file_type where id = v_bpo;
    insert into public.brand_po_lines (brand_po_id, customer_po_line_id, frame_id, qty_ordered)
    select v_bpo, l.id, l.frame_id, l.quantity
      from public.customer_po_lines l join public.frames f on f.id = l.frame_id
     where l.customer_po_id = p_customer_po_id and l.store_id = g.store_id and f.brand_id = g.brand_id
       and not exists (select 1 from public.brand_po_lines b where b.customer_po_line_id = l.id)
     order by l.created_at, l.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke execute on function public.ov_deleting(), public.ov_require_admin(), public.ov_delete_scope(text, uuid),
  public.ov_delete_preview(text, uuid), public.ov_delete_record(text, uuid, text),
  public.ov_create_missing_brand_pos(uuid) from anon, public;
revoke execute on function public.ov_delete_scope(text, uuid) from authenticated;
grant execute on function public.ov_deleting(), public.ov_require_admin(), public.ov_delete_preview(text, uuid),
  public.ov_delete_record(text, uuid, text), public.ov_create_missing_brand_pos(uuid) to authenticated;
