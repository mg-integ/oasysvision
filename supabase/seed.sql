-- SAMPLE DATA ONLY. Not real terms, rates, account numbers or UPCs.
-- Replace before go-live: owner/partner split, each store's payout method/rate/rebate share,
-- starting brands and stores, sales tax rates, company address and payment instructions.

insert into public.company_settings (company_name, address, phone, email, payment_instructions)
values ('Oasys Vision', 'Sample address, replace before go-live', '(000) 000-0000', 'billing@example.com',
        'Pay by ACH to the account on file (sample). Card payments carry a processing surcharge.');

-- Owner / partner split of Oasys Vision's share: 50/50 sample until the owner sets it.
insert into public.partner_split_terms (owner_pct, partner_pct, starts_on, note)
values (50, 50, '2026-01-01', 'Sample 50/50 until set before go-live');

-- Our profit on each brand: a % of the customer's discounted price (usually 5) or dollars per frame.
insert into public.brands (name, payment_terms, minimums, return_policy, profit_type, profit_value, invoice_columns) values
  ('Ray-Ban', 'Net 30 (sample)', 'None (sample)', 'Returns within 30 days with authorization (sample)', 'pct', 5,
   '{"upc": "UPC", "quantity": "Qty Shipped", "price": "Unit Price"}'),
  ('Oakley', 'Net 30 (sample)', 'None (sample)', 'Returns within 30 days with authorization (sample)', 'pct', 5, '{}'),
  ('Maui Jim', 'Net 60 (sample)', '6 frames per order (sample)', 'Defects only (sample)', 'pct', 5, '{}');

insert into public.stores (name, contact_name, email, phone, address) values
  ('My Glasses Guy', 'Sample contact', 'store1@example.com', '(000) 000-0001', 'Sample address'),
  ('Lens Center', 'Sample contact', 'store2@example.com', '(000) 000-0002', 'Sample address');

-- Each store's share of the profit (sample 50%).
insert into public.store_payout_terms (store_id, method, rate_pct, starts_on, note)
select id, 'profit_pct', 50, '2026-01-01', 'Sample' from public.stores;

insert into public.store_rebate_share_terms (store_id, share_pct, starts_on, note)
select id, 50, '2026-01-01', 'Sample' from public.stores;

-- Per store and brand: the discount we get from the brand and the one we give the customer (sample values),
-- and how the PO file is reformatted for the brand.
insert into public.store_brand_accounts (store_id, brand_id, account_number, brand_discount_pct, customer_discount_pct)
select s.id, b.id, 'SAMPLE-' || upper(left(replace(b.name, '-', ''), 3)) || '-' || row_number() over (partition by b.id order by s.name),
       20, 15
  from public.stores s cross join public.brands b;
update public.store_brand_accounts a set
  po_columns = '[{"from": "UPC", "to": "UPC"}, {"from": "QTY", "to": "Qty"}, {"from": "MODEL", "to": "Style"},
                 {"from": "FRAME COLOR", "to": "Color"}, {"from": "FRAME SIZE", "to": "Size"}]'
  from public.brands b where b.id = a.brand_id and b.name = 'Ray-Ban';

insert into public.frames (brand_id, model, color, size, collection, upc)
select b.id, f.model, f.color, f.size, f.collection, f.upc
  from (values
    ('Ray-Ban', 'RB2140 Wayfarer', 'Black', '50', 'Icons', '000000000101'),
    ('Ray-Ban', 'RB3025 Aviator', 'Gold', '58', 'Icons', '000000000102'),
    ('Ray-Ban', 'RB5154 Clubmaster', 'Tortoise', '51', 'Optical', '000000000103'),
    ('Oakley', 'OO9102 Holbrook', 'Matte Black', '55', 'Lifestyle', '000000000301'),
    ('Maui Jim', 'Peahi', 'Gloss Black', '65', 'Sport', '000000000201'),
    ('Maui Jim', 'Red Sands', 'Matte Grey', '56', 'Classic', '000000000202')
  ) as f(brand, model, color, size, collection, upc)
  join public.brands b on b.name = f.brand;

insert into public.customers (company_name, contact_name, email, billing_address, shipping_address, ship_to_state, payment_terms_days)
values
  ('EZ Contacts', 'Sample buyer', 'buyer@example.com', 'Sample billing address', 'Sample shipping address', 'NY', 30),
  ('Sample Eyewear Co', 'Sample buyer', 'buyer2@example.com', 'Sample billing address', 'Sample shipping address', 'CA', 30);
-- Which columns of EZ Contacts' PO file hold what (their column names, no order data).
update public.customers set import_columns =
  '{"upc": "UPC", "quantity": "QTY", "brand": "BRAND", "model": "MODEL", "color": "FRAME COLOR", "size": "FRAME SIZE", "expected_price": "COST PRICE"}'
 where company_name = 'EZ Contacts';

insert into public.customer_markup_terms (customer_id, markup_pct, starts_on, note)
select id, 5::numeric, '2026-01-01'::date, 'Owner example: 5% for EZ Contacts' from public.customers where company_name = 'EZ Contacts'
union all
select id, 8, '2026-01-01', 'Sample' from public.customers where company_name = 'Sample Eyewear Co';

-- Sample state rates only. Confirm real rates (and local add-ons) with the accountant.
insert into public.sales_tax_rates (state, rate_pct, starts_on, note) values
  ('NY', 4.0000, '2026-01-01', 'Sample'),
  ('CA', 7.2500, '2026-01-01', 'Sample'),
  ('TX', 6.2500, '2026-01-01', 'Sample'),
  ('FL', 6.0000, '2026-01-01', 'Sample');

-- A sample order, as if uploaded: EZ Contacts PO SAMPLE-1 through My Glasses Guy, made-up frames.
-- Ray-Ban: submitted, 3 of 4 lines in stock and shipped against brand invoice RB-SAMPLE-1, and invoiced;
-- one line back-ordered. Maui Jim: still New (file not yet sent).
do $$
declare
  v_cust uuid := (select id from public.customers where company_name = 'EZ Contacts');
  v_store uuid := (select id from public.stores where name = 'My Glasses Guy');
  v_rb uuid := (select id from public.brands where name = 'Ray-Ban');
  v_mj uuid := (select id from public.brands where name = 'Maui Jim');
  v_cpo uuid; v_bpo uuid; v_rec uuid; v_lines jsonb := '[]';
  r record;
begin
  for r in select * from (values
      (v_rb, '000000000101', 'RB2140 Wayfarer', 'Black', '50-22-150', 'Sunglasses', 2, '95.50'),
      (v_rb, '000000000102', 'RB3025 Aviator', 'Gold', '58-14-135', 'Sunglasses', 3, '95.50'),
      (v_rb, '000000000103', 'RB5154 Clubmaster', 'Tortoise', '51-21-145', 'Eyeglasses', 1, '87.75'),
      (v_rb, '000000000104', 'RB4165 Justin', 'Rubber Black', '54-16-145', 'Sunglasses', 2, '88.00'),
      (v_mj, '000000000201', 'Peahi', 'Gloss Black', '65-15-125', 'Sunglasses', 1, '199.00')
    ) as t(brand_id, upc, model, color, size, kind, qty, cost)
  loop
    v_lines := v_lines || jsonb_build_object('brand_id', r.brand_id, 'upc', r.upc, 'model', r.model, 'color', r.color,
      'size', r.size, 'quantity', r.qty,
      'row', jsonb_build_object('UPC', r.upc, 'QTY', r.qty::text, 'COST PRICE', r.cost,
        'BRAND', (select name from public.brands where id = r.brand_id), 'MODEL', r.model, 'PRODUCT TYPE', r.kind,
        'FRAME SIZE', r.size, 'FRAME COLOR', r.color));
  end loop;
  v_cpo := public.ov_import_customer_po(v_cust, v_store, 'SAMPLE-1', '2026-12-15', null,
    '["UPC","QTY","COST PRICE","BRAND","MODEL","PRODUCT TYPE","FRAME SIZE","FRAME COLOR"]', v_lines);

  select id into v_bpo from public.brand_pos where customer_po_id = v_cpo and brand_id = v_rb;
  perform public.ov_submit_brand_po(v_bpo, '2026-12-15');
  perform public.ov_set_line_statuses(v_bpo, (
    select jsonb_agg(jsonb_build_object('brand_po_line_id', l.id,
             'status', case when f.upc = '000000000104' then 'backordered' else 'in_stock' end))
      from public.brand_po_lines l join public.frames f on f.id = l.frame_id where l.brand_po_id = v_bpo));
  v_rec := public.ov_receive_and_ship(v_bpo, '2026-12-19', 'RB-SAMPLE-1', null, 'UPS', '1Z-SAMPLE-0001', null, (
    select jsonb_agg(jsonb_build_object('brand_po_line_id', l.id, 'quantity', l.qty_ordered,
             'list_cost', case f.upc when '000000000101' then '120.00' when '000000000102' then '150.00' else '110.00' end))
      from public.brand_po_lines l join public.frames f on f.id = l.frame_id
     where l.brand_po_id = v_bpo and f.upc <> '000000000104'));
  perform public.ov_create_invoice(v_rec, '2026-12-19', 25.00, null);
end $$;
