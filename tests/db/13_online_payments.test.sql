-- Online payments: the card fee, who can call what, and recording a payment exactly once. All rolled back.
begin;
do $$
declare v_inv public.customer_invoices; v_tok text; v_bal numeric; v_fee numeric; r jsonb; v_id uuid; v_profit numeric;
begin
  update public.company_settings set home_state = 'NY', online_payments_enabled = true;

  perform test.eq('fee is our cost, on the total including the fee', public.ov_card_fee(8300, 'NY'), 248.19);
  perform test.ok('fee does not exceed what Stripe takes', 248.19 <= round(8548.19 * 0.029 + 0.30, 2));
  perform test.eq('small invoice: held to 3%', public.ov_card_fee(20, 'NY'), 0.60);
  perform test.eq('Colorado: held to 2%', public.ov_card_fee(8300, 'CO'), 166.00);
  perform test.ok('Connecticut: no fee allowed', public.ov_card_fee(8300, 'CT') is null);
  update public.company_settings set home_state = 'MA';
  perform test.ok('seller in Massachusetts: no fee anywhere', public.ov_card_fee(8300, 'NY') is null);
  update public.company_settings set home_state = 'NY';

  perform test.eq('every invoice has a pay link',
    (select count(*) from public.customer_invoices i where not exists (select 1 from public.invoice_pay_links where invoice_id = i.id)), 0::bigint);
  select i.* into v_inv from public.customer_invoices i where public.ov_invoice_balance(i.id) > 0 order by invoice_number limit 1;
  update public.company_settings set card_fee_state_caps = card_fee_state_caps - v_inv.ship_to_state::text;
  select token into v_tok from public.invoice_pay_links where invoice_id = v_inv.id;
  v_bal := public.ov_invoice_balance(v_inv.id);
  v_fee := public.ov_card_fee(v_bal, v_inv.ship_to_state);
  select sum(profit) into v_profit from public.profit_lines;

  perform test.ok('unknown link shows nothing', public.ov_pay_page('nope') is null);
  r := public.ov_pay_page(v_tok);
  perform test.eq('page shows the balance', r->>'balance', v_bal::text);
  perform test.eq('page shows the card total', r->>'card_total', (v_bal + v_fee)::text);
  perform test.ok('page shows no cost, profit or store', r::text !~* 'store|profit|cost');

  perform test.raises('debit card refused', format('select public.ov_start_online_payment(%L, ''card'', ''debit'', null, %s)', v_tok, v_bal), 'can''t be used');
  perform test.raises('unagreed total refused', format('select public.ov_start_online_payment(%L, ''card'', ''credit'', null, %s)', v_tok, v_bal), 'has changed');

  -- A failed card, then a card that works.
  r := public.ov_start_online_payment(v_tok, 'card', 'credit', 'Visa ending 4242', v_bal + v_fee);
  v_id := (r->>'id')::uuid;
  perform test.raises('one payment at a time', format('select public.ov_start_online_payment(%L, ''ach'', null, null, %s)', v_tok, v_bal), 'already under way');
  perform public.ov_update_online_payment(v_id, 'pi_1', 'failed', 'Declined', null);
  perform test.eq('failed payment changes nothing', public.ov_invoice_balance(v_inv.id), v_bal);
  r := public.ov_start_online_payment(v_tok, 'card', 'credit', 'Visa ending 4242', v_bal + v_fee);
  v_id := (r->>'id')::uuid;
  perform public.ov_update_online_payment(v_id, 'pi_2', 'processing', null, null);
  perform test.ok('another payment''s news is ignored', not public.ov_update_online_payment(v_id, 'pi_9', 'succeeded', null, null));
  perform public.ov_update_online_payment(v_id, 'pi_2', 'succeeded', null, null);
  perform public.ov_update_online_payment(v_id, 'pi_2', 'succeeded', null, null);
  perform public.ov_update_online_payment(v_id, 'pi_2', 'processing', null, null);
  perform test.eq('recorded once, with the fee kept apart',
    (select count(*) || ' ' || sum(amount) || ' ' || sum(card_surcharge) from public.customer_payments where reference = 'Stripe pi_2'),
    '1 ' || v_bal || ' ' || v_fee);
  perform test.eq('invoice is paid', (select status::text from public.customer_invoices where id = v_inv.id), 'paid');
  perform test.eq('the fee is not profit', (select sum(profit) from public.profit_lines), v_profit);
  perform test.raises('a paid invoice can''t be paid again', format('select public.ov_start_online_payment(%L, ''ach'', null, null, %s)', v_tok, v_bal), 'already paid');
end $$;
rollback;

-- The invoice was paid another way while a bank transfer was on its way.
begin;
do $$
declare v_inv public.customer_invoices; v_tok text; v_bal numeric; v_id uuid; r jsonb;
begin
  update public.company_settings set home_state = 'NY', online_payments_enabled = true;
  select i.* into v_inv from public.customer_invoices i where public.ov_invoice_balance(i.id) > 10 order by invoice_number limit 1;
  select token into v_tok from public.invoice_pay_links where invoice_id = v_inv.id;
  v_bal := public.ov_invoice_balance(v_inv.id);
  r := public.ov_start_online_payment(v_tok, 'ach', null, 'Test Bank ending 6789', v_bal);
  v_id := (r->>'id')::uuid;
  perform test.eq('no fee on a bank payment, written in dollars and cents', r->>'card_fee', '0.00');
  perform public.ov_update_online_payment(v_id, 'pi_3', 'processing', null, null);
  perform test.raises('an invoice being paid can''t be deleted',
    format('delete from public.customer_invoices where id = %L', v_inv.id), '');
  perform test.raises('its total can''t change either',
    format('select public.ov_update_invoice(%L, %L, %L, %s, null, ''[]'')', v_inv.id, v_inv.invoice_date, v_inv.due_date, v_inv.shipping_amount + 1),
    'its total can''t change now');
  perform public.ov_update_invoice(v_inv.id, v_inv.invoice_date, v_inv.due_date + 5, v_inv.shipping_amount, 'Later is fine', '[]');
  perform public.ov_record_customer_payment(v_inv.customer_id, current_date, 'check', v_bal - 10, 0, null, null,
    jsonb_build_array(jsonb_build_object('invoice_id', v_inv.id, 'amount', v_bal - 10)));
  perform public.ov_update_online_payment(v_id, 'pi_3', 'succeeded', null, null);
  perform test.eq('only what was owed is applied', public.ov_invoice_balance(v_inv.id), 0::numeric);
  perform test.eq('the extra is flagged', (select problem from public.online_payments where id = v_id),
    format('$%s more came in than was still owed. Refund it in Stripe.', v_bal - 10));
end $$;
rollback;
