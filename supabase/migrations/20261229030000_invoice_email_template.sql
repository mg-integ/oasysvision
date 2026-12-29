-- The invoice email's wording, edited in Settings (owner, 29 Dec 2026). Empty = the app's standard wording.
--   {invoice number}, {PO number}, {customer}, {invoice total}, {amount due}, {due date} and {company} are filled in when it's sent.
alter table public.company_settings
  add column invoice_email_subject text check (length(invoice_email_subject) <= 200 and invoice_email_subject !~ '[\r\n]'),
  add column invoice_email_message text check (length(invoice_email_message) <= 4000),
  add column invoice_email_closing text check (length(invoice_email_closing) <= 4000);
