-- SAMPLE DATA ONLY. Brings a database seeded before 23 Dec 2026 up to the sample setup of the simpler flow,
-- without removing anything: adds what is missing and fills empty new settings. Safe to run more than once.

insert into public.brands (name, payment_terms, minimums, return_policy)
select 'Oakley', 'Net 30 (sample)', 'None (sample)', 'Returns within 30 days with authorization (sample)'
 where not exists (select 1 from public.brands where name = 'Oakley');

update public.brands set invoice_columns = '{"upc": "UPC", "quantity": "Qty Shipped", "price": "Unit Price"}'
 where name = 'Ray-Ban' and invoice_columns = '{}';

insert into public.stores (name, contact_name, email, phone, address)
select 'Lens Center', 'Sample contact', 'store2@example.com', '(000) 000-0002', 'Sample address'
 where not exists (select 1 from public.stores where name = 'Lens Center');

insert into public.store_payout_terms (store_id, method, rate_pct, starts_on, note)
select s.id, 'profit_pct', 50, '2026-01-01', 'Sample'
  from public.stores s
 where s.name = 'Lens Center' and not exists (select 1 from public.store_payout_terms t where t.store_id = s.id);

insert into public.store_rebate_share_terms (store_id, share_pct, starts_on, note)
select s.id, 50, '2026-01-01', 'Sample'
  from public.stores s
 where s.name = 'Lens Center' and not exists (select 1 from public.store_rebate_share_terms t where t.store_id = s.id);

-- Sample discounts: 20% from the brand, 15% to the customer, where none are set yet.
update public.store_brand_accounts set brand_discount_pct = 20, customer_discount_pct = 15
 where brand_discount_pct = 0 and customer_discount_pct = 0;

insert into public.store_brand_accounts (store_id, brand_id, account_number, brand_discount_pct, customer_discount_pct)
select s.id, b.id, 'SAMPLE-' || upper(left(replace(b.name, '-', ''), 3)) || '-' || left(md5(s.name), 4), 20, 15
  from public.stores s cross join public.brands b
 where s.name in ('My Glasses Guy', 'Lens Center')
   and not exists (select 1 from public.store_brand_accounts a where a.store_id = s.id and a.brand_id = b.id);

update public.store_brand_accounts a set
  po_columns = '[{"from": "UPC", "to": "UPC"}, {"from": "QTY", "to": "Qty"}, {"from": "MODEL", "to": "Style"},
                 {"from": "FRAME COLOR", "to": "Color"}, {"from": "FRAME SIZE", "to": "Size"}]'
  from public.brands b where b.id = a.brand_id and b.name = 'Ray-Ban' and a.po_columns = '[]';

insert into public.frames (brand_id, model, color, size, collection, upc)
select b.id, 'OO9102 Holbrook', 'Matte Black', '55', 'Lifestyle', '000000000301'
  from public.brands b
 where b.name = 'Oakley' and not exists (select 1 from public.frames f where f.upc = '000000000301');

update public.customers set import_columns =
  '{"upc": "UPC", "quantity": "QTY", "brand": "BRAND", "model": "MODEL", "color": "FRAME COLOR", "size": "FRAME SIZE", "expected_price": "COST PRICE"}'
 where company_name = 'EZ Contacts' and import_columns is null;
