-- The invoice email's wording (owner, 29 Dec 2026). Each block is rolled back.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  update public.company_settings set invoice_email_subject = 'Invoice {invoice number}', invoice_email_message = E'Hi,\nhere it is';
  perform test.ok('the owner can change the wording', (select invoice_email_message from public.company_settings) like 'Hi,%');
  perform test.raises('a subject is one line', $q$update public.company_settings set invoice_email_subject = E'a\nBcc: x@y.com'$q$, 'check constraint');
end $$;
rollback;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare n integer;
begin
  update public.company_settings set invoice_email_message = 'x';
  get diagnostics n = row_count;
  perform test.eq('staff cannot change the wording', n, 0);
end $$;
rollback;
