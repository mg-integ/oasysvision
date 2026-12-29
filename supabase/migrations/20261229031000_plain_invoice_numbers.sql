-- New invoices get a plain number in place of OV-INV-1009, starting at 1109 as the owner asked. Invoices already
-- issued keep the number they were issued with.
update public.number_sequences set prefix = '', next_value = greatest(next_value, 1109), updated_at = now() where name = 'invoice';

-- These messages relied on the prefix to say that the number is an invoice's. Only their wording changes, so the
-- functions are taken as they stand instead of being copied here.
do $$
declare r record; v_def text;
begin
  for r in select * from (values
    ('ov_undo_receiving', 'Already invoiced on %.', 'Already on invoice %.'),
    ('ov_record_customer_payment', 'still due on %''', 'still due on invoice %'''),
    ('ov_keep_invoice_being_paid', 'An online payment for % is', 'An online payment for invoice % is')) as t (fn, was, becomes)
  loop
    select pg_get_functiondef(p.oid) into strict v_def
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn;
    if position(r.was in v_def) = 0 then raise exception 'Message not found in %', r.fn; end if;
    execute replace(v_def, r.was, r.becomes);
  end loop;
end $$;
