-- Paying invoices online through Stripe (owner, 25 Dec 2026): bank transfer (ACH) with no fee, or credit card
-- with the card fee added to the customer's total.
--   Each invoice has a private pay link. The pay page has no login, so everything it reads or writes goes
--   through the functions below, which only the server's secret key (service_role) may call.
--   A payment is recorded once Stripe says the money arrived (for a bank transfer, days after the customer pays).
--   The card fee is saved as the payment's card surcharge, so it never counts as profit.

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
alter table public.company_settings
  add column online_payments_enabled boolean not null default false,
  add column home_state char(2) check (home_state ~ '^[A-Z]{2}$'),
  -- What Stripe charges us for a card. The fee passed on may never be more than this.
  add column card_cost_pct numeric(7,4) not null default 2.9 check (card_cost_pct >= 0 and card_cost_pct < 20),
  add column card_cost_fixed numeric(14,2) not null default 0.30 check (card_cost_fixed >= 0),
  -- The most a state allows, in %. 0 = the state doesn't allow a card fee. States not listed: Visa's 3%.
  add column card_fee_state_caps jsonb not null
    default '{"CT": 0, "MA": 0, "ME": 0, "PR": 0, "TX": 0, "CO": 2, "OK": 2}'
    check (jsonb_typeof(card_fee_state_caps) = 'object'),
  -- Debit and prepaid cards, and states that don't allow a fee: take the card and absorb its cost, or refuse it.
  add column cards_without_fee boolean not null default false,
  -- The seller's own state limits the fee too, so it must be known first.
  add constraint online_payments_need_state check (not online_payments_enabled or home_state is not null);

-- ---------------------------------------------------------------------------
-- Pay links: one unguessable link per invoice, made with the invoice.
-- ---------------------------------------------------------------------------
create table public.invoice_pay_links (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references public.customer_invoices (id) on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);
insert into public.invoice_pay_links (invoice_id) select id from public.customer_invoices;

create or replace function public.ov_add_pay_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.invoice_pay_links (invoice_id) values (new.id);
  return null;
end $$;
create trigger add_pay_link after insert on public.customer_invoices
  for each row execute function public.ov_add_pay_link();

-- ---------------------------------------------------------------------------
-- Every try at paying online.
-- ---------------------------------------------------------------------------
create table public.online_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid references public.customer_invoices (id) on delete set null,
  invoice_number text not null,
  customer_id uuid not null references public.customers (id),
  method public.payment_method not null check (method in ('ach', 'card')),
  amount numeric(14,2) not null check (amount > 0),               -- toward the invoice
  card_fee numeric(14,2) not null default 0 check (card_fee >= 0), -- on top, never profit
  status text not null default 'starting'
    check (status in ('starting', 'action_needed', 'processing', 'succeeded', 'failed', 'canceled')),
  stripe_payment_intent_id text unique,
  paid_with text,                    -- "Visa ending 4242"
  next_url text,                     -- Stripe's page for confirming a bank account by small deposit
  failure text,                      -- why it failed, in Stripe's words
  problem text,                      -- needs a person: disputed, refunded, or more than was owed
  customer_payment_id uuid references public.customer_payments (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (method = 'card' or card_fee = 0)
);
create index on public.online_payments (invoice_id);
create index on public.online_payments (customer_id);
create index on public.online_payments (customer_payment_id);
create trigger set_updated_at before update on public.online_payments
  for each row execute function public.ov_set_updated_at();

create trigger audit after insert or update or delete on public.invoice_pay_links
  for each row execute function public.ov_audit();
create trigger audit after insert or update or delete on public.online_payments
  for each row execute function public.ov_audit();

alter table public.invoice_pay_links enable row level security;
alter table public.invoice_pay_links force row level security;
alter table public.online_payments enable row level security;
alter table public.online_payments force row level security;
create policy internal_read on public.invoice_pay_links for select to authenticated using (public.ov_is_internal());
create policy internal_read on public.online_payments for select to authenticated using (public.ov_is_internal());
revoke all on public.invoice_pay_links, public.online_payments from anon, authenticated;
grant select on public.invoice_pay_links, public.online_payments to authenticated;

-- Still under way, so the invoice can't be paid again, repriced or deleted. A 'starting' row that never got further
-- (the server stopped mid-way) stops counting after 10 minutes.
create or replace function public.ov_online_payment_open(p public.online_payments) returns boolean
language sql stable as $$
  select p.status in ('action_needed', 'processing')
      or (p.status = 'starting' and p.created_at > now() - interval '10 minutes')
$$;

-- The customer agreed to an amount, so the invoice stays and its total holds until the payment is settled.
create or replace function public.ov_keep_invoice_being_paid() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.online_payments p where p.invoice_id = old.id and public.ov_online_payment_open(p)) then
    raise exception 'An online payment for % is on its way, so %', old.invoice_number,
      case tg_op when 'DELETE' then 'it can''t be deleted now' else 'its total can''t change now' end;
  end if;
  return case tg_op when 'DELETE' then old else new end;
end $$;
create trigger keep_invoice_being_paid before delete on public.customer_invoices
  for each row execute function public.ov_keep_invoice_being_paid();
create trigger keep_total_being_paid before update of total on public.customer_invoices
  for each row when (new.total is distinct from old.total) execute function public.ov_keep_invoice_being_paid();

-- ---------------------------------------------------------------------------
-- The card fee for an amount shipped to a state; null where no fee is allowed.
-- The lowest of: what the card costs us (Stripe charges its rate on the fee too), Visa's 3%, and the limits of
-- the customer's state and ours. Rounded down, so it is never over any of them.
-- ---------------------------------------------------------------------------
create or replace function public.ov_card_fee(p_amount numeric, p_state text) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare s public.company_settings; v_cap numeric;
begin
  select * into s from public.company_settings;
  v_cap := least(3, (s.card_fee_state_caps->>upper(p_state))::numeric, (s.card_fee_state_caps->>s.home_state)::numeric);
  if v_cap <= 0 then return null; end if;
  return trunc(least((p_amount * s.card_cost_pct / 100 + s.card_cost_fixed) / (1 - s.card_cost_pct / 100),
                     p_amount * v_cap / 100), 2);
end $$;

-- What the pay page shows: the customer's copy of the invoice and nothing internal. Null for an unknown link.
create or replace function public.ov_pay_page(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i public.customer_invoices; s public.company_settings; c public.customers; v_balance numeric; v_fee numeric;
begin
  select inv.* into i from public.invoice_pay_links l join public.customer_invoices inv on inv.id = l.invoice_id
   where l.token = p_token;
  if not found then return null; end if;
  select * into s from public.company_settings;
  select * into c from public.customers where id = i.customer_id;
  v_balance := public.ov_invoice_balance(i.id);
  v_fee := case when v_balance > 0 then public.ov_card_fee(v_balance, i.ship_to_state) end;
  return jsonb_build_object(
    'enabled', s.online_payments_enabled,
    'balance', v_balance::text,
    'card_fee', v_fee::text,
    'card_total', (v_balance + v_fee)::text,
    'cards_without_fee', s.cards_without_fee,
    'company', jsonb_build_object('company_name', s.company_name, 'address', s.address,
      'email', s.email, 'payment_instructions', s.payment_instructions, 'logo_path', s.logo_path),
    'bill_to', jsonb_build_object('company_name', c.company_name, 'billing_address', c.billing_address),
    'invoice', jsonb_build_object('invoice_number', i.invoice_number, 'invoice_date', i.invoice_date,
      'due_date', i.due_date, 'customer', c.company_name,
      'customer_po_number', (select po_number from public.customer_pos where id = i.customer_po_id),
      'subtotal', i.subtotal::text, 'shipping_amount', i.shipping_amount::text, 'tax_rate_pct', i.tax_rate_pct::text,
      'tax_amount', i.tax_amount::text, 'total', i.total::text,
      'paid', (select coalesce(sum(amount), 0) from public.customer_payment_allocations where invoice_id = i.id)::text,
      'credited', (select coalesce(sum(total), 0) from public.credit_notes where invoice_id = i.id)::text,
      'balance', v_balance::text),
    'notes', i.notes,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'line_no', l.line_no, 'description', l.description,
        'upc', l.upc, 'quantity', l.quantity, 'unit_price', l.unit_price::text)
        order by l.line_no), '[]') from public.customer_invoice_lines l where l.invoice_id = i.id),
    -- The latest try, unless it was given up.
    'last', (select jsonb_build_object('id', p.id, 'status', p.status, 'open', public.ov_online_payment_open(p),
        'method', p.method, 'amount', p.amount::text, 'card_fee', p.card_fee::text, 'total', (p.amount + p.card_fee)::text,
        'paid_with', p.paid_with, 'next_url', p.next_url, 'failure', p.failure, 'intent', p.stripe_payment_intent_id)
        from public.online_payments p where p.invoice_id = i.id and p.status <> 'canceled'
        order by public.ov_online_payment_open(p) desc, p.created_at desc, p.id limit 1));
end $$;

-- Begins a payment of the whole balance. p_funding is the card's type as Stripe reports it ('credit', 'debit',
-- 'prepaid', 'unknown'). Refuses if the total is no longer the one the customer agreed to.
create or replace function public.ov_start_online_payment(
  p_token text, p_method public.payment_method, p_funding text, p_paid_with text, p_total numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.customer_invoices; s public.company_settings; v_balance numeric; v_fee numeric(14,2) := 0; v_id uuid;
begin
  -- Hold the invoice so two payments can't start at once.
  select inv.* into i from public.customer_invoices inv
   where inv.id = (select invoice_id from public.invoice_pay_links where token = p_token) for update;
  if not found then raise exception 'This payment link is not valid'; end if;
  select * into s from public.company_settings;
  if not s.online_payments_enabled then raise exception 'Online payment is turned off'; end if;
  if exists (select 1 from public.online_payments p where p.invoice_id = i.id and public.ov_online_payment_open(p)) then
    raise exception 'A payment for this invoice is already under way';
  end if;
  if (select count(*) from public.online_payments where invoice_id = i.id and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many tries. Please wait an hour or contact us.';
  end if;
  v_balance := public.ov_invoice_balance(i.id);
  if v_balance <= 0 then raise exception 'This invoice is already paid'; end if;
  if p_method = 'card' then
    -- Card rules allow the fee on credit cards only.
    v_fee := case when p_funding = 'credit' then public.ov_card_fee(v_balance, i.ship_to_state) end;
    if v_fee is null and not s.cards_without_fee then raise exception 'This card can''t be used here'; end if;
    v_fee := coalesce(v_fee, 0);
  end if;
  if v_balance + v_fee is distinct from p_total then
    raise exception 'The amount due has changed. Reload the page and try again.';
  end if;
  insert into public.online_payments (invoice_id, invoice_number, customer_id, method, amount, card_fee, paid_with)
  values (i.id, i.invoice_number, i.customer_id, p_method, v_balance, v_fee, p_paid_with)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'invoice_number', i.invoice_number, 'amount', v_balance::text,
                            'card_fee', v_fee::text, 'total', (v_balance + v_fee)::text);
end $$;

-- Saves where Stripe says a payment stands, and records it against the invoice the first time it succeeds.
-- Safe to call again with the same news. Returns false for a payment that isn't ours.
create or replace function public.ov_update_online_payment(
  p_id uuid, p_intent text, p_status text, p_failure text, p_next_url text) returns boolean
language plpgsql security definer set search_path = public as $$
declare o public.online_payments; v_apply numeric := 0; v_payment uuid; v_problem text;
begin
  -- Invoice first, then payment: the same order as everywhere else.
  perform 1 from public.customer_invoices
    where id = (select invoice_id from public.online_payments where id = p_id) for update;
  select * into o from public.online_payments where id = p_id for update;
  if not found or (o.stripe_payment_intent_id is not null and o.stripe_payment_intent_id is distinct from p_intent) then
    return false;
  end if;
  if o.status = 'succeeded' then return true; end if;

  if p_status = 'succeeded' then
    if o.invoice_id is not null then
      v_apply := greatest(0, least(o.amount, public.ov_invoice_balance(o.invoice_id)));
    end if;
    if v_apply > 0 then
      insert into public.customer_payments (customer_id, received_on, method, amount, card_surcharge, reference, notes)
      values (o.customer_id, current_date, o.method, v_apply, o.card_fee, 'Stripe ' || p_intent,
              concat_ws(' ', 'Paid online', 'with ' || o.paid_with))
      returning id into v_payment;
      insert into public.customer_payment_allocations (payment_id, invoice_id, amount) values (v_payment, o.invoice_id, v_apply);
      perform public.ov_refresh_invoice_status(o.invoice_id);
    end if;
    if v_apply < o.amount then
      v_problem := format('$%s more came in than was still owed. Refund it in Stripe.', o.amount - v_apply);
    end if;
  end if;
  update public.online_payments
     set status = p_status, stripe_payment_intent_id = coalesce(p_intent, stripe_payment_intent_id),
         failure = p_failure, next_url = p_next_url, customer_payment_id = v_payment, problem = v_problem
   where id = p_id;
  return true;
end $$;

-- A dispute or refund in Stripe. The recorded payment is left for a person to check.
create or replace function public.ov_flag_online_payment(p_intent text, p_problem text) returns void
language sql security definer set search_path = public as $$
  update public.online_payments set problem = p_problem where stripe_payment_intent_id = p_intent
$$;

create or replace function public.ov_clear_online_problem(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.ov_require_internal();
  update public.online_payments set problem = null where id = p_id;
end $$;

revoke execute on function public.ov_add_pay_link(), public.ov_keep_invoice_being_paid(),
  public.ov_online_payment_open(public.online_payments), public.ov_card_fee(numeric, text), public.ov_pay_page(text),
  public.ov_start_online_payment(text, public.payment_method, text, text, numeric),
  public.ov_update_online_payment(uuid, text, text, text, text), public.ov_flag_online_payment(text, text),
  public.ov_clear_online_problem(uuid) from anon, authenticated, public;
grant usage on schema public to service_role;
grant execute on function public.ov_pay_page(text),
  public.ov_start_online_payment(text, public.payment_method, text, text, numeric),
  public.ov_update_online_payment(uuid, text, text, text, text), public.ov_flag_online_payment(text, text) to service_role;
grant execute on function public.ov_clear_online_problem(uuid) to authenticated;
