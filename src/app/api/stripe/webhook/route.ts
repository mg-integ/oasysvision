import type Stripe from "stripe";
import { stripe, syncPayment } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";

// Stripe tells us here when a payment moves. A bank transfer takes days, so this is what marks its invoice paid.
// The latest state is always read back from Stripe, so late, repeated or out-of-order events do no harm.
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = request.headers.get("stripe-signature");
  if (!secret || !signature) return new Response("Not set up", { status: 400 });
  let event: Stripe.Event;
  try {
    event = await stripe().webhooks.constructEventAsync(await request.text(), signature, secret);
  } catch {
    return new Response("Bad signature", { status: 400 });
  }

  // An error here answers 500, and Stripe sends the event again later.
  switch (event.type) {
    case "payment_intent.processing":
    case "payment_intent.requires_action":
    case "payment_intent.succeeded":
    case "payment_intent.payment_failed":
    case "payment_intent.canceled": {
      const pi = event.data.object;
      // Payments made in Stripe outside this app have no id of ours.
      if (pi.metadata.online_payment_id) await syncPayment(pi.metadata.online_payment_id, pi.id);
      break;
    }
    case "charge.dispute.created":
      await flag(event.data.object.payment_intent, "The customer or their bank is disputing this payment. Answer it in Stripe.");
      break;
    case "charge.refunded":
      await flag(event.data.object.payment_intent, "Refunded in Stripe, but still recorded as paid here.");
      break;
  }
  return Response.json({ received: true });
}

async function flag(intent: string | Stripe.PaymentIntent | null, problem: string) {
  if (!intent) return;
  const { error } = await createAdminClient().rpc("ov_flag_online_payment", {
    p_intent: typeof intent === "string" ? intent : intent.id,
    p_problem: problem,
  });
  if (error) throw new Error(error.message);
}
