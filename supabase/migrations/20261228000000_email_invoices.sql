-- Emailing invoices to customers from the office mailbox (owner, 25 Dec 2026).
--   Issuing an invoice emails it to the customer, if switched on in Settings and the mailbox is connected.
--   Every try is kept here, sent or not. The invoice itself still never changes: "Emailed to customer" is worked
--   out from this list.

alter table public.company_settings
  add column auto_email_invoices boolean not null default true;

create table public.invoice_emails (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.customer_invoices (id) on delete cascade,
  sent_to text not null,             -- "a@shop.com, b@shop.com"
  error text,                        -- why it wasn't sent; null = sent
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index on public.invoice_emails (invoice_id, created_at);
create trigger audit after insert or update or delete on public.invoice_emails
  for each row execute function public.ov_audit();

alter table public.invoice_emails enable row level security;
alter table public.invoice_emails force row level security;
create policy internal_read on public.invoice_emails for select to authenticated using (public.ov_is_internal());
create policy internal_insert on public.invoice_emails for insert to authenticated with check (public.ov_is_internal());
revoke all on public.invoice_emails from anon, authenticated;
grant select, insert on public.invoice_emails to authenticated;

-- v_invoices as before, plus when the invoice was last emailed.
create or replace view public.v_invoices with (security_invoker = true) as
select i.id, i.invoice_number, i.invoice_date, i.due_date, i.status, i.customer_id, c.company_name as customer,
       i.customer_po_id, cp.po_number as customer_po_number, i.receiving_id,
       i.subtotal::text as subtotal, i.shipping_amount::text as shipping_amount,
       i.tax_rate_pct::text as tax_rate_pct, i.tax_amount::text as tax_amount, i.total::text as total,
       coalesce((select sum(amount) from public.customer_payment_allocations where invoice_id = i.id), 0)::text as paid,
       coalesce((select sum(total) from public.credit_notes where invoice_id = i.id), 0)::text as credited,
       public.ov_invoice_balance(i.id)::text as balance,
       greatest(0, current_date - i.due_date) as days_overdue,
       case when public.ov_invoice_balance(i.id) <= 0 then 'paid'
            when current_date <= i.due_date then 'current'
            when current_date - i.due_date <= 30 then '1-30'
            when current_date - i.due_date <= 60 then '31-60'
            when current_date - i.due_date <= 90 then '61-90'
            else '90+' end as aging_bucket,
       (select max(e.created_at) from public.invoice_emails e where e.invoice_id = i.id and e.error is null) as emailed_at
  from public.customer_invoices i
  join public.customers c on c.id = i.customer_id
  join public.customer_pos cp on cp.id = i.customer_po_id;
