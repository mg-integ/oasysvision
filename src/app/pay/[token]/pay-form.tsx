"use client";

import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { money } from "@/lib/money";
import { checkPayment, payInvoice, quoteCard, startOver, type Quote } from "./actions";

type Method = "ach" | "card";
/** fee is null where no fee is allowed; others = debit and prepaid cards are taken too, without the fee. */
type CardTerms = { fee: string | null; total: string; others: boolean };
type Props = { token: string; publishableKey: string; amount: string; cents: number; card: CardTerms | null };

// Stripe's script is loaded once, from Stripe, as their rules require.
let loading: Promise<Stripe | null> | undefined;
const stripeFor = (key: string) => (loading ??= loadStripe(key));

const appearance = {
  variables: { colorPrimary: "#2f5bff", colorText: "#10162b", colorDanger: "#b3261e", borderRadius: "7px", fontSizeBase: "14px" },
};

export function PayForm(props: Props) {
  const [method, setMethod] = useState<Method>("ach");
  const [busy, setBusy] = useState(false);
  const { amount, card } = props;
  return (
    <>
      <fieldset className="pay-methods" disabled={busy}>
        <legend className="sr-only">How would you like to pay?</legend>
        <label>
          <input type="radio" name="method" checked={method === "ach"} onChange={() => setMethod("ach")} />
          <span>
            <strong>Bank account</strong>
            <span className="note">No fee</span>
          </span>
          <strong className="total">{money(amount)}</strong>
        </label>
        {card && (
          <label>
            <input type="radio" name="method" checked={method === "card"} onChange={() => setMethod("card")} />
            <span>
              <strong>{card.others ? "Card" : "Credit card"}</strong>
              <span className="note">
                {card.fee === null ? "No fee" : `Includes a ${money(card.fee)} card fee`}
                {card.fee !== null && card.others && " (credit cards only)"}
              </span>
            </span>
            <strong className="total">{money(card.total)}</strong>
          </label>
        )}
      </fieldset>
      <Elements
        key={method}
        stripe={stripeFor(props.publishableKey)}
        options={{
          mode: "payment",
          amount: props.cents,
          currency: "usd",
          allowedPaymentMethodTypes: [method === "ach" ? "us_bank_account" : "card"],
          appearance,
        }}
      >
        <Details {...props} method={method} busy={busy} setBusy={setBusy} />
      </Elements>
    </>
  );
}

function Details({ token, amount, card, method, busy, setBusy }: Props & { method: Method; busy: boolean; setBusy: (b: boolean) => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [review, setReview] = useState<(Quote & { detailsId: string }) | null>(null);

  async function pay(detailsId: string, total: string) {
    const result = await payInvoice(token, method, detailsId, email, total);
    if ("error" in result) {
      // Stripe's details can be used once, so the customer enters them again.
      setReview(null);
      setError(result.error);
      return;
    }
    if (result.clientSecret && stripe) {
      // The bank wants to check it's really them. How it ended is read from Stripe, not from here.
      await stripe.handleNextAction({ clientSecret: result.clientSecret });
      await checkPayment(token);
    }
    router.refresh();
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch {
      setError("We lost the connection. Reload this page to see whether your payment went through.");
    } finally {
      setBusy(false);
    }
  }

  const submit = () =>
    run(async () => {
      if (!stripe || !elements) return;
      const checked = await elements.submit();
      if (checked.error) return setError(checked.error.message ?? "Check the details above.");
      const { error, confirmationToken } = await stripe.createConfirmationToken({
        elements,
        params: { payment_method_data: { billing_details: { email } } },
      });
      if (error) return setError(error.message ?? "Check the details above.");
      if (method === "ach") return pay(confirmationToken.id, amount);
      const quote = await quoteCard(token, confirmationToken.id);
      if ("error" in quote) return setError(quote.error);
      setReview({ ...quote, detailsId: confirmationToken.id });
    });

  return (
    <>
      <form
        className="form"
        hidden={!!review}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) submit();
        }}
      >
        <label>
          Email for your receipt
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <PaymentElement
          onReady={() => setReady(true)}
          onLoadError={() => setError("The payment form didn't load. Reload the page to try again.")}
          options={{
            fields: { billingDetails: { email: "never" } },
            wallets: { applePay: "never", googlePay: "never", link: "never" },
          }}
        />
        {method === "card" && !card?.others && <p className="note">Credit cards only. Debit and prepaid cards can&apos;t be used here.</p>}
        {error && (
          <p className="pay-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={!ready || busy} data-pending={busy}>
          {method === "ach" ? `Pay ${money(amount)}` : "Continue"}
        </button>
      </form>
      {review && (
        <div className="form">
          <dl className="dl">
            <div>
              <dt>Invoice</dt>
              <dd>{money(review.amount)}</dd>
            </div>
            <div>
              <dt>Card fee</dt>
              <dd>{money(review.fee)}</dd>
            </div>
            <div>
              <dt>
                <strong>Total on {review.paidWith}</strong>
              </dt>
              <dd>
                <strong>{money(review.total)}</strong>
              </dd>
            </div>
          </dl>
          {/[1-9]/.test(review.fee) && (
            <p className="note">The fee covers what the card costs us, and no more. Paying from a bank account has no fee.</p>
          )}
          <button type="button" disabled={busy} data-pending={busy} onClick={() => run(() => pay(review.detailsId, review.total))}>
            Pay {money(review.total)}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => setReview(null)}>
            Go back
          </button>
        </div>
      )}
    </>
  );
}

export function StartOver({ token }: { token: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <>
      <button
        type="button"
        className="secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await startOver(token);
            setError(result.error);
            router.refresh();
          })
        }
      >
        Pay another way
      </button>
      {error && <p className="note">{error}</p>}
    </>
  );
}
