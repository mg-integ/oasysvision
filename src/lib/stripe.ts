import "server-only";
import Stripe from "stripe";
import { onlineStatus } from "./pay";
import { createAdminClient, hasAdminKey } from "./supabase/admin";

// Adding a card fee is a Stripe preview feature, so that one call asks for this version of their API.
// https://docs.stripe.com/payments/cards/surcharge
export const SURCHARGE_API_VERSION = "2026-12-16.preview";

export const stripePublishableKey = () => process.env.STRIPE_PUBLISHABLE_KEY;

/** Every key online payment needs is in the environment settings. */
export const stripeReady = () =>
  !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PUBLISHABLE_KEY && process.env.STRIPE_WEBHOOK_SECRET) && hasAdminKey();

let client: Stripe | undefined;
export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  return (client ??= new Stripe(key));
}

/** Saves where Stripe says a payment stands; once it succeeds, the invoice is marked paid. */
export async function savePayment(id: string, pi: Stripe.PaymentIntent) {
  const status = onlineStatus(pi.status);
  const { error } = await createAdminClient().rpc("ov_update_online_payment", {
    p_id: id,
    p_intent: pi.id,
    p_status: status,
    p_failure: status === "failed" ? (pi.last_payment_error?.message ?? "The payment didn't go through.") : null,
    p_next_url: pi.next_action?.verify_with_microdeposits?.hosted_verification_url ?? null,
  });
  if (error) throw new Error(`Saving online payment ${id}: ${error.message}`);
  return status;
}

/** Asks Stripe for the latest on a payment and saves it. */
export async function syncPayment(id: string, intentId: string) {
  return savePayment(id, await stripe().paymentIntents.retrieve(intentId));
}
