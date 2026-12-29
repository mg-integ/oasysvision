-- Emailing invoices (owner, 25 Dec 2026). Uses the seeded invoices. Each block is rolled back.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare inv uuid; n integer;
begin
  select id into inv from public.v_invoices order by invoice_number limit 1;
  insert into public.invoice_emails (invoice_id, sent_to, error) values (inv, 'ap@shop.com', 'refused');
  perform test.ok('a failed try does not count as emailed', (select emailed_at from public.v_invoices where id = inv) is null);
  insert into public.invoice_emails (invoice_id, sent_to) values (inv, 'ap@shop.com');
  perform test.ok('a sent one does', (select emailed_at from public.v_invoices where id = inv) is not null);
  perform test.raises('the list of emails cannot be edited', 'update public.invoice_emails set error = null', 'permission denied');
  update public.company_settings set auto_email_invoices = false;
  get diagnostics n = row_count;
  perform test.eq('staff cannot switch automatic emails off', n, 0);
end $$;
rollback;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$
begin
  perform test.raises('store viewers cannot record emails',
    $q$insert into public.invoice_emails (invoice_id, sent_to) values (gen_random_uuid(), 'x@shop.com')$q$, 'row-level security');
end $$;
rollback;

-- Deleting an invoice takes its emails with it.
begin;
do $$
declare inv uuid;
begin
  select i.id into inv from public.customer_invoices i
   where jsonb_array_length(public.ov_delete_preview('invoice', i.id)->'blockers') = 0 limit 1;
  insert into public.invoice_emails (invoice_id, sent_to) values (inv, 'ap@shop.com');
  perform public.ov_delete_record('invoice', inv, public.ov_delete_preview('invoice', inv)->>'token');
  perform test.eq('emails go with the invoice', (select count(*) from public.invoice_emails where invoice_id = inv), 0::bigint);
end $$;
rollback;
