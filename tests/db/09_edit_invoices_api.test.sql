-- Editing invoices through the API: staff can, a store viewer can't, and nobody can write the tables directly.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true) \gset
do $$
declare i record;
begin
  select id, invoice_date, due_date, shipping_amount, notes into i from public.customer_invoices limit 1;
  perform public.ov_update_invoice(i.id, i.invoice_date, i.due_date + 5, i.shipping_amount, i.notes, null);
  perform test.eq('staff can edit an invoice', (select due_date from public.customer_invoices where id = i.id), i.due_date + 5);
  update public.customer_invoice_lines set unit_price = 1 where invoice_id = i.id;
  perform test.ok('staff can''t write invoice lines directly', not exists (select 1 from public.customer_invoice_lines where unit_price = 1));
  perform test.ok('staff can read the to-invoice list', (select count(*) from public.v_to_invoice) >= 0);
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true) \gset
do $$
begin
  perform test.raises('a store viewer can''t edit invoices',
    $q$select public.ov_update_invoice(gen_random_uuid(), current_date, current_date, 0, null, null)$q$, 'Only the owner');
  perform test.eq('a store viewer sees nothing to invoice', (select count(*) from public.v_to_invoice), 0::bigint);
end $$;
rollback;
