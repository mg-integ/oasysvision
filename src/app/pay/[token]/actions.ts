"use server";

// The customer's side of paying an invoice. Nobody is signed in: the link's token is what gives access, and
// every amount is worked out here from the database, never taken from the browser.

import Stripe from "stripe";
import { cardQuote, siteUrl, toCents, type PayPageData } from "@/lib/pay";
import { savePayment, stripe, stripeReady, SURCHARGE_API_VERSION, syncPayment } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";

const TRY_AGAIN = "Something went wrong on our side, and you haven't been charged. Please try again.";
const NO_FEE_CARD =
  "We can only take credit cards here, not debit or prepaid cards. Please use a credit card or pay from your bank account.";

async function load(token: string): Promise<PayPageData | null> {
  const { data, error } = await createAdminClient().rpc("ov_pay_page", { p_token: token });
  if (error) throw new Error(error.message);
  return data as PayPageData | null;
}

/** The payment details the customer typed into Stripe's form, read back from Stripe. */
async function readDetails(detailsId: string) {
  const preview = (await stripe().confirmationTokens.retrieve(detailsId)).payment_method_preview;
  const card = preview?.card;
  const bank = preview?.us_bank_account;
  const brand = card?.brand ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : "Card";
  return {
    type: preview?.type,
    funding: card?.funding ?? "unknown",
    paidWith: card ? `${brand} ending ${card.last4}` : bank ? `${bank.bank_name ?? "Bank account"} ending ${bank.last4}` : null,
  };
}

export type Quote = { paidWith: string; amount: string; fee: string; total: string };

/** The exact fee and total for this card, for the customer to agree to before paying. */
export async function quoteCard(token: string, detailsId: string): Promise<Quote | { error: string }> {
  try {
    const [page, details] = await Promise.all([load(token), readDetails(detailsId)]);
    if (!page?.enabled || details.type !== "card") return { error: TRY_AGAIN };
    const quote = cardQuote(page, details.funding);
    if (!quote) return { error: NO_FEE_CARD };
    return { paidWith: details.paidWith ?? "Card", amount: page.balance, ...quote };
  } catch (e) {
    console.error("quoteCard", e);
    return { error: TRY_AGAIN };
  }
}

export type PayResult = { status: string; clientSecret?: string } | { error: string };

export async function payInvoice(
  token: string,
  method: "ach" | "card",
  detailsId: string,
  email: string,
  agreedTotal: string,
): Promise<PayResult> {
  if (!stripeReady() || (method !== "ach" && method !== "card")) return { error: TRY_AGAIN };
  let started: { id: string; invoice_number: string; amount: string; card_fee: string; total: string };
  let amounts: { total: number; fee: number };
  try {
    const details = await readDetails(detailsId);
    if (details.type !== (method === "ach" ? "us_bank_account" : "card")) return { error: TRY_AGAIN };
    const { data, error } = await createAdminClient().rpc("ov_start_online_payment", {
      p_token: token,
      p_method: method,
      p_funding: method === "card" ? details.funding : null,
      p_paid_with: details.paidWith,
      p_total: agreedTotal,
    });
    // The function's own messages are written for the customer.
    if (error) return { error: error.code === "P0001" ? error.message : TRY_AGAIN };
    started = data;
    amounts = { total: toCents(started.total), fee: toCents(started.card_fee) };
  } catch (e) {
    console.error("payInvoice", e);
    return { error: TRY_AGAIN };
  }

  const { total, fee } = amounts;
  const params: Stripe.PaymentIntentCreateParams & { amount_details?: { surcharge?: { amount: number } } } = {
    amount: total,
    currency: "usd",
    allowed_payment_method_types: [method === "ach" ? "us_bank_account" : "card"],
    confirmation_token: detailsId,
    confirm: true,
    return_url: `${siteUrl()}/pay/${token}`,
    receipt_email: email || undefined,
    description: `Invoice ${started.invoice_number}`,
    metadata: { online_payment_id: started.id, invoice_number: started.invoice_number },
    // Tells the card networks how much of the total is the fee. Stripe refuses it on a debit card.
    ...(fee > 0 && { amount_details: { surcharge: { amount: fee } } }),
  };
  try {
    const pi = await stripe().paymentIntents.create(params, {
      idempotencyKey: started.id,
      ...(fee > 0 && { apiVersion: SURCHARGE_API_VERSION }),
    });
    const status = await savePayment(started.id, pi);
    // A bank account confirmed by small deposit is finished later, from the link on the page.
    const checkNow = status === "action_needed" && !pi.next_action?.verify_with_microdeposits;
    return { status, clientSecret: checkNow ? (pi.client_secret ?? undefined) : undefined };
  } catch (e) {
    console.error("payInvoice", started.id, e);
    const known = e instanceof Stripe.errors.StripeError && !(e instanceof Stripe.errors.StripeConnectionError) && (e.statusCode ?? 500) < 500;
    if (!known) {
      // Stripe may have taken the payment. Leave it open: the webhook settles it, and a second try is held back.
      return { error: "We couldn't confirm whether your payment went through. Please check back in 10 minutes before trying again." };
    }
    const failed = e.payment_intent;
    const message = e instanceof Stripe.errors.StripeCardError ? e.message : TRY_AGAIN;
    await createAdminClient().rpc("ov_update_online_payment", {
      p_id: started.id,
      p_intent: failed?.id ?? null,
      p_status: "failed",
      p_failure: e.message,
      p_next_url: null,
    });
    return { error: message };
  }
}

/** After a bank or card check in the browser: asks Stripe how it ended. */
export async function checkPayment(token: string): Promise<void> {
  const last = (await load(token))?.last;
  if (last?.open && last.intent) await syncPayment(last.id, last.intent);
}

/** Gives up a payment that is waiting on the customer, so they can pay another way. */
export async function startOver(token: string): Promise<{ error?: string }> {
  const last = (await load(token))?.last;
  if (!last?.intent || last.status !== "action_needed") return {};
  try {
    await savePayment(last.id, await stripe().paymentIntents.cancel(last.intent));
    return {};
  } catch {
    // Too late to cancel: it went through or failed in the meantime.
    await syncPayment(last.id, last.intent);
    return { error: "That payment had already moved on. Here is where it stands." };
  }
}
