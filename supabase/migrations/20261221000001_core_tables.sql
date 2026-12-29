-- Oasys Vision stage 1: core tables.
-- Money: amounts numeric(14,2), unit costs numeric(14,4), percentages numeric(7,4).
-- Every table: uuid key, created/updated times, created_by, row-level security (see the security migration)
-- and an audit trigger.

create extension if not exists pgcrypto;
create extension if not exists btree_gist;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('pending', 'owner', 'partner', 'staff', 'store_viewer');
create type public.payout_method as enum ('profit_pct', 'list_cost_pct', 'flat_per_frame');
create type public.discount_rule_type as enum ('store_account', 'volume', 'collection', 'promotion');
create type public.brand_po_status as enum ('new', 'partially_received', 'closed');
create type public.closure_reason as enum ('cancelled', 'closed_short');
create type public.invoice_status as enum ('issued', 'partially_paid', 'paid');
create type public.credit_reason as enum ('return', 'defect', 'unsold', 'price_correction', 'other');
create type public.payment_method as enum ('ach', 'card', 'check', 'wire', 'other');
create type public.rebate_status as enum ('expected', 'earned', 'received');

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------
create or replace function public.ov_set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  email text,
  role public.app_role not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
create table public.company_settings (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),
  company_name text not null default 'Oasys Vision',
  address text,
  phone text,
  email text,
  website text,
  payment_instructions text,
  logo_path text not null default '/brand/oasys-vision-two-color.svg',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- Owner / partner split of Oasys Vision's share. Dated; never overlapping.
create table public.partner_split_terms (
  id uuid primary key default gen_random_uuid(),
  owner_pct numeric(7,4) not null check (owner_pct between 0 and 100),
  partner_pct numeric(7,4) not null check (partner_pct between 0 and 100),
  starts_on date not null,
  ends_on date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (owner_pct + partner_pct = 100),
  check (ends_on is null or ends_on >= starts_on),
  exclude using gist (daterange(starts_on, ends_on, '[]') with &&)
);

-- Gap-free document numbers (brand POs, invoices, credit notes).
create table public.number_sequences (
  name text primary key,
  prefix text not null,
  next_value bigint not null default 1001,
  updated_at timestamptz not null default now()
);
insert into public.number_sequences (name, prefix) values
  ('brand_po', 'OV-PO-'),
  ('invoice', 'OV-INV-'),
  ('credit_note', 'OV-CN-');

-- ---------------------------------------------------------------------------
-- Stores and brands
-- ---------------------------------------------------------------------------
create table public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  contact_name text,
  email text,
  phone text,
  address text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table public.user_store_access (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (user_id, store_id)
);

create table public.brands (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  payment_terms text,
  minimums text,
  return_policy text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- A store's account with a brand. No passwords are ever stored.
create table public.store_brand_accounts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  brand_id uuid not null references public.brands (id),
  account_number text not null,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (store_id, brand_id)
);

-- How a store is paid. Dated; the terms in force on the customer PO date are copied onto the order.
create table public.store_payout_terms (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  method public.payout_method not null,
  rate_pct numeric(7,4) check (rate_pct between 0 and 100),
  flat_amount numeric(14,2) check (flat_amount >= 0),
  starts_on date not null,
  ends_on date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (ends_on is null or ends_on >= starts_on),
  check (
    (method in ('profit_pct', 'list_cost_pct') and rate_pct is not null and flat_amount is null)
    or (method = 'flat_per_frame' and flat_amount is not null and rate_pct is null)
  ),
  exclude using gist (store_id with =, daterange(starts_on, ends_on, '[]') with &&)
);

-- The store's share of brand rebates. Dated.
create table public.store_rebate_share_terms (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  share_pct numeric(7,4) not null check (share_pct between 0 and 100),
  starts_on date not null,
  ends_on date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (ends_on is null or ends_on >= starts_on),
  exclude using gist (store_id with =, daterange(starts_on, ends_on, '[]') with &&)
);

-- Frames hold no price: the list cost is typed from each brand PO.
create table public.frames (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id),
  model text not null,
  color text,
  size text,
  collection text,
  upc text unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- Dated discount rules. Matching rules apply one after another, in stack_order.
create table public.discount_rules (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id),
  store_brand_account_id uuid references public.store_brand_accounts (id),
  rule_type public.discount_rule_type not null,
  name text not null,
  collection text,
  min_quantity integer check (min_quantity > 0),
  discount_pct numeric(7,4) not null check (discount_pct > 0 and discount_pct < 100),
  stack_order integer not null default 1,
  starts_on date not null,
  ends_on date,
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (ends_on is null or ends_on >= starts_on),
  check (rule_type <> 'store_account' or store_brand_account_id is not null),
  check (rule_type <> 'volume' or min_quantity is not null),
  check (rule_type <> 'collection' or collection is not null)
);

-- ---------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  company_name text not null unique,
  contact_name text,
  email text,
  phone text,
  billing_address text,
  shipping_address text,
  ship_to_state char(2),
  tax_id text,
  resale_certificate_number text,
  -- Off by default until the owner's accountant confirms whether certificate holders are exempt.
  resale_exempt boolean not null default false,
  payment_terms_days integer not null default 30 check (payment_terms_days >= 0),
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table public.customer_markup_terms (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id),
  markup_pct numeric(7,4) not null check (markup_pct >= 0 and markup_pct < 1000),
  starts_on date not null,
  ends_on date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (ends_on is null or ends_on >= starts_on),
  exclude using gist (customer_id with =, daterange(starts_on, ends_on, '[]') with &&)
);

create table public.sales_tax_rates (
  id uuid primary key default gen_random_uuid(),
  state char(2) not null,
  rate_pct numeric(7,4) not null check (rate_pct between 0 and 100),
  starts_on date not null,
  ends_on date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (ends_on is null or ends_on >= starts_on),
  exclude using gist (state with =, daterange(starts_on, ends_on, '[]') with &&)
);

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
create table public.customer_pos (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id),
  po_number text not null,
  po_date date not null,
  ship_to_address text,
  ship_to_state char(2) not null,
  markup_pct numeric(7,4) not null,           -- saved from customer_markup_terms on po_date
  markup_terms_id uuid references public.customer_markup_terms (id),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (customer_id, po_number)
);

create table public.customer_po_lines (
  id uuid primary key default gen_random_uuid(),
  customer_po_id uuid not null references public.customer_pos (id),
  frame_id uuid not null references public.frames (id),
  quantity integer not null check (quantity > 0),
  store_id uuid not null references public.stores (id),
  -- Saved terms in force on the customer PO date. Never changed afterwards.
  payout_method public.payout_method not null,
  payout_rate_pct numeric(7,4),
  payout_flat_amount numeric(14,2),
  payout_terms_id uuid references public.store_payout_terms (id),
  rebate_share_pct numeric(7,4) not null,
  rebate_share_terms_id uuid references public.store_rebate_share_terms (id),
  owner_pct numeric(7,4) not null,
  partner_pct numeric(7,4) not null,
  partner_split_terms_id uuid references public.partner_split_terms (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- Our PO to the brand, placed by the store on its own account. Serves exactly one customer PO.
create table public.brand_pos (
  id uuid primary key default gen_random_uuid(),
  our_po_number text not null unique,
  store_po_number text,
  customer_po_id uuid not null references public.customer_pos (id),
  store_brand_account_id uuid not null references public.store_brand_accounts (id),
  store_id uuid not null references public.stores (id),
  brand_id uuid not null references public.brands (id),
  po_date date not null,
  status public.brand_po_status not null default 'new',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table public.brand_po_lines (
  id uuid primary key default gen_random_uuid(),
  brand_po_id uuid not null references public.brand_pos (id),
  customer_po_line_id uuid not null unique references public.customer_po_lines (id),
  frame_id uuid not null references public.frames (id),
  qty_ordered integer not null check (qty_ordered > 0),
  qty_received integer not null default 0 check (qty_received >= 0),
  qty_closed integer not null default 0 check (qty_closed >= 0),
  list_cost numeric(14,4) not null check (list_cost >= 0),   -- typed from the store's brand PO
  rule_discounts jsonb not null default '[]',               -- the rules applied, in order, as saved
  discount_overridden boolean not null default false,
  override_discount_pct numeric(7,4) check (override_discount_pct >= 0 and override_discount_pct < 100),
  override_note text,
  effective_discount_pct numeric(7,4) not null default 0,
  net_unit_cost numeric(14,4) not null,                     -- the store's cost per frame
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (qty_received + qty_closed <= qty_ordered),
  check (not discount_overridden or (override_discount_pct is not null and coalesce(btrim(override_note), '') <> ''))
);

-- ---------------------------------------------------------------------------
-- Receiving (our pickup from the store), back orders, shipping
-- ---------------------------------------------------------------------------
create table public.receivings (
  id uuid primary key default gen_random_uuid(),
  brand_po_id uuid not null references public.brand_pos (id),
  received_on date not null,
  brand_invoice_number text not null,
  -- Recorded for reference only: the store absorbs the brand's shipping and tax (owner decision, 21 Dec 2026).
  brand_invoice_shipping numeric(14,2) not null default 0 check (brand_invoice_shipping >= 0),
  brand_invoice_tax numeric(14,2) not null default 0 check (brand_invoice_tax >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table public.receiving_lines (
  id uuid primary key default gen_random_uuid(),
  receiving_id uuid not null references public.receivings (id),
  brand_po_line_id uuid not null references public.brand_po_lines (id),
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (receiving_id, brand_po_line_id)
);

create table public.back_order_closures (
  id uuid primary key default gen_random_uuid(),
  brand_po_line_id uuid not null references public.brand_po_lines (id),
  quantity integer not null check (quantity > 0),
  reason public.closure_reason not null,
  note text not null check (btrim(note) <> ''),
  closed_on date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table public.shipments (
  id uuid primary key default gen_random_uuid(),
  receiving_id uuid not null unique references public.receivings (id),
  shipped_on date not null,
  carrier text,
  tracking_number text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- ---------------------------------------------------------------------------
-- Invoicing
-- ---------------------------------------------------------------------------
create table public.customer_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  customer_id uuid not null references public.customers (id),
  customer_po_id uuid not null references public.customer_pos (id),
  receiving_id uuid unique references public.receivings (id),
  invoice_date date not null,
  due_date date not null,
  ship_to_address text,
  ship_to_state char(2) not null,
  tax_rate_pct numeric(7,4) not null,
  resale_exempt boolean not null,
  subtotal numeric(14,2) not null,
  shipping_amount numeric(14,2) not null default 0 check (shipping_amount >= 0),
  tax_amount numeric(14,2) not null,
  total numeric(14,2) not null,
  status public.invoice_status not null default 'issued',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- Customer-facing lines only. Cost and profit live in profit_lines.
create table public.customer_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.customer_invoices (id),
  line_no integer not null,
  receiving_line_id uuid references public.receiving_lines (id),
  customer_po_line_id uuid not null references public.customer_po_lines (id),
  frame_id uuid not null references public.frames (id),
  description text not null,
  upc text,
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) not null,
  line_subtotal numeric(14,2) not null,
  tax_rate_pct numeric(7,4) not null,
  tax_amount numeric(14,2) not null,
  line_total numeric(14,2) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (invoice_id, line_no)
);

create table public.credit_notes (
  id uuid primary key default gen_random_uuid(),
  credit_number text not null unique,
  invoice_id uuid not null references public.customer_invoices (id),
  customer_id uuid not null references public.customers (id),
  credit_date date not null,
  reason public.credit_reason not null,
  note text not null check (btrim(note) <> ''),
  subtotal numeric(14,2) not null,
  shipping_amount numeric(14,2) not null default 0 check (shipping_amount >= 0),
  tax_amount numeric(14,2) not null,
  total numeric(14,2) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table public.credit_note_lines (
  id uuid primary key default gen_random_uuid(),
  credit_note_id uuid not null references public.credit_notes (id),
  invoice_line_id uuid not null references public.customer_invoice_lines (id),
  quantity integer not null default 0 check (quantity >= 0),  -- frames going back to the store
  returns_to_store boolean not null,
  amount numeric(14,2) not null check (amount > 0),           -- credited, before tax
  tax_amount numeric(14,2) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check ((returns_to_store and quantity > 0) or (not returns_to_store and quantity = 0))
);

-- ---------------------------------------------------------------------------
-- Profit: one row per invoice line or credit note line, worked out only from saved terms.
-- ---------------------------------------------------------------------------
create table public.profit_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_line_id uuid unique references public.customer_invoice_lines (id),
  credit_note_line_id uuid unique references public.credit_note_lines (id),
  entry_date date not null,
  invoice_id uuid not null references public.customer_invoices (id),
  customer_id uuid not null references public.customers (id),
  customer_po_id uuid not null references public.customer_pos (id),
  brand_po_id uuid not null references public.brand_pos (id),
  store_id uuid not null references public.stores (id),
  brand_id uuid not null references public.brands (id),
  frame_id uuid not null references public.frames (id),
  quantity integer not null,               -- frames; negative when they go back to the store
  revenue numeric(14,2) not null,          -- before shipping and tax
  store_unit_cost numeric(14,4) not null,
  store_cost numeric(14,2) not null,
  profit numeric(14,2) not null,
  payout_method public.payout_method not null,
  payout_rate_pct numeric(7,4),
  payout_flat_amount numeric(14,2),
  list_cost numeric(14,4) not null,
  store_payout numeric(14,2) not null,
  oasys_share numeric(14,2) not null,
  owner_pct numeric(7,4) not null,
  partner_pct numeric(7,4) not null,
  owner_share numeric(14,2) not null,
  partner_share numeric(14,2) not null,
  owed_to_store numeric(14,2) not null,    -- store_cost + store_payout
  loss_flag boolean not null default false, -- payout more than profit: store still paid, flagged for review
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check ((invoice_line_id is null) <> (credit_note_line_id is null)),
  check (profit = revenue - store_cost),
  check (oasys_share = profit - store_payout),
  check (owner_share + partner_share = oasys_share),
  check (owed_to_store = store_cost + store_payout)
);

-- ---------------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------------
create table public.customer_payments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id),
  received_on date not null,
  method public.payment_method not null,
  amount numeric(14,2) not null check (amount > 0),          -- applied to invoices
  card_surcharge numeric(14,2) not null default 0 check (card_surcharge >= 0), -- never profit
  reference text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (method = 'card' or card_surcharge = 0)
);

create table public.customer_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.customer_payments (id),
  invoice_id uuid not null references public.customer_invoices (id),
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (payment_id, invoice_id)
);

create table public.store_payouts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  paid_on date not null,
  method public.payment_method not null,
  amount numeric(14,2) not null,
  reference text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table public.store_payout_allocations (
  id uuid primary key default gen_random_uuid(),
  store_payout_id uuid not null references public.store_payouts (id),
  profit_line_id uuid not null unique references public.profit_lines (id),
  amount numeric(14,2) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

-- ---------------------------------------------------------------------------
-- Rebates (tables only in stage 1; screens in stage 2)
-- ---------------------------------------------------------------------------
create table public.rebate_rules (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id),
  store_brand_account_id uuid references public.store_brand_accounts (id),
  name text not null,
  how_earned text not null,
  target_quantity integer,
  target_amount numeric(14,2),
  rebate_pct numeric(7,4),
  rebate_amount numeric(14,2),
  period_start date not null,
  period_end date not null,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (period_end >= period_start)
);

create table public.rebate_entries (
  id uuid primary key default gen_random_uuid(),
  rebate_rule_id uuid references public.rebate_rules (id),
  brand_id uuid not null references public.brands (id),
  store_id uuid not null references public.stores (id),
  period_start date not null,
  period_end date not null,
  amount numeric(14,2) not null check (amount >= 0),
  status public.rebate_status not null default 'expected',
  received_on date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (period_end >= period_start),
  check (status <> 'received' or received_on is not null)
);

create table public.rebate_splits (
  id uuid primary key default gen_random_uuid(),
  rebate_entry_id uuid not null unique references public.rebate_entries (id),
  store_share_pct numeric(7,4) not null,
  store_amount numeric(14,2) not null,
  oasys_amount numeric(14,2) not null,
  owner_pct numeric(7,4) not null,
  partner_pct numeric(7,4) not null,
  owner_amount numeric(14,2) not null,
  partner_amount numeric(14,2) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (owner_amount + partner_amount = oasys_amount)
);

-- ---------------------------------------------------------------------------
-- Audit history: written only by triggers.
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id uuid,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data jsonb,
  new_data jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

-- Indexes for common lookups
create index on public.customer_po_lines (customer_po_id);
create index on public.brand_pos (customer_po_id);
create index on public.brand_pos (status);
create index on public.brand_po_lines (brand_po_id);
create index on public.receivings (brand_po_id);
create index on public.receiving_lines (brand_po_line_id);
create index on public.customer_invoices (customer_id);
create index on public.customer_invoice_lines (invoice_id);
create index on public.profit_lines (entry_date);
create index on public.profit_lines (store_id);
create index on public.profit_lines (customer_id);
create index on public.profit_lines (brand_id);
create index on public.audit_log (table_name, row_id);
create index on public.discount_rules (brand_id, starts_on);

-- updated_at triggers on every table that has the column
do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'updated_at' and tb.table_type = 'BASE TABLE'
      and c.table_name <> 'number_sequences'
  loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.ov_set_updated_at()', t);
  end loop;
end $$;
