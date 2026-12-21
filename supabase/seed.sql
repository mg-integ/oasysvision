-- SAMPLE DATA ONLY. Not real terms, rates, account numbers or UPCs.
-- Replace before go-live: owner/partner split, each store's payout method/rate/rebate share,
-- starting brands and stores, sales tax rates, company address and payment instructions.

insert into public.company_settings (company_name, address, phone, email, payment_instructions)
values ('Oasys Vision', 'Sample address, replace before go-live', '(000) 000-0000', 'billing@example.com',
        'Pay by ACH to the account on file (sample). Card payments carry a processing surcharge.');

-- Owner / partner split of Oasys Vision's share: 50/50 sample until the owner sets it.
insert into public.partner_split_terms (owner_pct, partner_pct, starts_on, note)
values (50, 50, '2026-01-01', 'Sample 50/50 until set before go-live');

insert into public.brands (name, payment_terms, minimums, return_policy) values
  ('Ray-Ban', 'Net 30 (sample)', 'None (sample)', 'Returns within 30 days with authorization (sample)'),
  ('Maui Jim', 'Net 60 (sample)', '6 frames per order (sample)', 'Defects only (sample)');

insert into public.stores (name, contact_name, email, phone, address) values
  ('My Glasses Guy', 'Sample contact', 'store1@example.com', '(000) 000-0001', 'Sample address'),
  ('Sample Optical B', 'Sample contact', 'store2@example.com', '(000) 000-0002', 'Sample address'),
  ('Sample Optical C', 'Sample contact', 'store3@example.com', '(000) 000-0003', 'Sample address');

-- One sample store per payout method.
insert into public.store_payout_terms (store_id, method, rate_pct, flat_amount, starts_on, note)
select id, 'profit_pct'::public.payout_method, 50::numeric, null::numeric, '2026-01-01'::date, 'Sample' from public.stores where name = 'My Glasses Guy'
union all
select id, 'list_cost_pct', 10, null, '2026-01-01', 'Sample' from public.stores where name = 'Sample Optical B'
union all
select id, 'flat_per_frame', null, 5.00, '2026-01-01', 'Sample' from public.stores where name = 'Sample Optical C';

insert into public.store_rebate_share_terms (store_id, share_pct, starts_on, note)
select id, 50, '2026-01-01', 'Sample' from public.stores;

insert into public.store_brand_accounts (store_id, brand_id, account_number)
select s.id, b.id, 'SAMPLE-' || upper(left(replace(b.name, '-', ''), 3)) || '-' || row_number() over (partition by b.id order by s.name)
  from public.stores s cross join public.brands b;

insert into public.frames (brand_id, model, color, size, collection, upc)
select b.id, f.model, f.color, f.size, f.collection, f.upc
  from (values
    ('Ray-Ban', 'RB2140 Wayfarer', 'Black', '50', 'Icons', '000000000101'),
    ('Ray-Ban', 'RB3025 Aviator', 'Gold', '58', 'Icons', '000000000102'),
    ('Ray-Ban', 'RB5154 Clubmaster', 'Tortoise', '51', 'Optical', '000000000103'),
    ('Maui Jim', 'Peahi', 'Gloss Black', '65', 'Sport', '000000000201'),
    ('Maui Jim', 'Red Sands', 'Matte Grey', '56', 'Classic', '000000000202')
  ) as f(brand, model, color, size, collection, upc)
  join public.brands b on b.name = f.brand;

-- Dated discount rules (sample). They stack in order: 20% then 10% on 100+ frames.
insert into public.discount_rules (brand_id, store_brand_account_id, rule_type, name, discount_pct, stack_order, starts_on)
select b.id, a.id, 'store_account', 'My Glasses Guy account discount', 20, 1, '2026-01-01'
  from public.brands b join public.store_brand_accounts a on a.brand_id = b.id
  join public.stores s on s.id = a.store_id
 where b.name = 'Ray-Ban' and s.name = 'My Glasses Guy';
insert into public.discount_rules (brand_id, rule_type, name, min_quantity, discount_pct, stack_order, starts_on)
select id, 'volume', 'Volume 100+ frames', 100, 10, 2, '2026-01-01' from public.brands where name = 'Ray-Ban';
insert into public.discount_rules (brand_id, rule_type, name, discount_pct, stack_order, starts_on, ends_on)
select id, 'promotion', 'Holiday promotion', 5, 3, '2026-12-01', '2026-12-31' from public.brands where name = 'Maui Jim';

insert into public.customers (company_name, contact_name, email, billing_address, shipping_address, ship_to_state, payment_terms_days)
values
  ('EZ Contacts', 'Sample buyer', 'buyer@example.com', 'Sample billing address', 'Sample shipping address', 'NY', 30),
  ('Sample Eyewear Co', 'Sample buyer', 'buyer2@example.com', 'Sample billing address', 'Sample shipping address', 'CA', 30);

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

-- A sample order: EZ Contacts PO 123 for 100 Wayfarers through My Glasses Guy.
-- 80 picked up, shipped and invoiced; 20 still on back order.
do $$
declare
  v_cust uuid := (select id from public.customers where company_name = 'EZ Contacts');
  v_store uuid := (select id from public.stores where name = 'My Glasses Guy');
  v_frame uuid := (select id from public.frames where upc = '000000000101');
  v_frame2 uuid := (select id from public.frames where upc = '000000000102');
  v_acct uuid := (select a.id from public.store_brand_accounts a join public.brands b on b.id = a.brand_id
                   where a.store_id = (select id from public.stores where name = 'My Glasses Guy') and b.name = 'Ray-Ban');
  v_cpo uuid; v_bpo uuid; v_rec uuid; l1 uuid; l2 uuid;
begin
  v_cpo := public.ov_create_customer_po(v_cust, '123', '2026-12-01', 'Sample shipping address', 'NY', null,
    jsonb_build_array(jsonb_build_object('frame_id', v_frame, 'quantity', 100, 'store_id', v_store),
                      jsonb_build_object('frame_id', v_frame2, 'quantity', 10, 'store_id', v_store)));
  select id into l1 from public.customer_po_lines where customer_po_id = v_cpo and frame_id = v_frame;
  select id into l2 from public.customer_po_lines where customer_po_id = v_cpo and frame_id = v_frame2;
  v_bpo := public.ov_create_brand_po(v_cpo, v_acct, '2026-12-02', 'MGG-SAMPLE-456', null,
    jsonb_build_array(jsonb_build_object('customer_po_line_id', l1, 'list_cost', '120.00'),
                      jsonb_build_object('customer_po_line_id', l2, 'list_cost', '150.00')));
  v_rec := public.ov_receive(v_bpo, '2026-12-10', 'RB-INV-SAMPLE-1', 0, 0, 'First pickup',
    (select jsonb_agg(jsonb_build_object('brand_po_line_id', id,
              'quantity', case when frame_id = v_frame then 80 else 10 end))
       from public.brand_po_lines where brand_po_id = v_bpo));
  perform public.ov_ship_receiving(v_rec, '2026-12-11', 'UPS', '1Z-SAMPLE-0001', null);
  perform public.ov_create_invoice(v_rec, '2026-12-11', 25.00, null);
end $$;
