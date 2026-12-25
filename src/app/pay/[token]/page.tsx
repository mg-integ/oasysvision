import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Icon } from "@/components/icons";
import { InvoiceDocument } from "@/components/invoice-document";
import { money } from "@/lib/money";
import { toCents, type PayPageData } from "@/lib/pay";
import { stripePublishableKey, stripeReady, syncPayment } from "@/lib/stripe";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { PayForm, StartOver } from "./pay-form";

// The link itself is the key to this page, so it stays out of search engines and other sites' logs.
export const metadata: Metadata = { title: "Pay invoice", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function PayPage(props: PageProps<"/pay/[token]">) {
  return (
    <Suspense>
      <PayPageBody {...props} />
    </Suspense>
  );
}

async function load(token: string) {
  const { data, error } = await createAdminClient().rpc("ov_pay_page", { p_token: token });
  if (error) throw new Error(error.message);
  return data as PayPageData | null;
}

async function PayPageBody({ params }: PageProps<"/pay/[token]">) {
  await connection();
  const { token } = await params;
  if (!hasAdminKey()) notFound();
  let data = await load(token);
  if (!data) notFound();
  if (data.last?.open && data.last.intent && stripeReady()) {
    // Catches up if Stripe's own message hasn't reached us yet.
    try {
      await syncPayment(data.last.id, data.last.intent);
      data = (await load(token))!;
    } catch (e) {
      console.error("pay page sync", e);
    }
  }
  const { last, company, invoice } = data;
  const owed = /[1-9]/.test(data.balance) && !data.balance.startsWith("-");
  const cardOffered = data.card_fee !== null || data.cards_without_fee;
  const key = stripePublishableKey();

  return (
    <div className="pay">
      <div className="card pay-box">
        <div className="pay-head">
          <h1>
            {owed ? "Pay invoice" : "Invoice"} {invoice.invoice_number}
          </h1>
          <div className="pay-amount">{money(data.balance)}</div>
          <p className="note">{owed ? `Due to ${company.company_name}` : "Nothing left to pay"}</p>
        </div>
        {!owed ? (
          <Notice kind="ok" title="This invoice is paid. Thank you!" />
        ) : last?.open && last.status === "processing" ? (
          <Notice kind="ok" title={`Your payment of ${money(last.total)} is on its way.`}>
            Bank payments usually take a few business days to arrive. There&apos;s nothing more to do.
          </Notice>
        ) : last?.open && last.status === "action_needed" ? (
          <>
            <Notice kind="wait" title={last.next_url ? "Confirm your bank account to finish paying." : "This payment isn't finished."}>
              {last.next_url
                ? "Stripe sends a small deposit to your account in 1 to 2 business days. Once it's there, open the link below and enter its code."
                : "Your bank asked for a check that wasn't completed. You haven't been charged."}
            </Notice>
            {last.next_url && (
              <a className="btn" href={last.next_url}>
                Confirm bank account
              </a>
            )}
            <StartOver token={token} />
          </>
        ) : last?.open ? (
          <Notice kind="wait" title="We're checking on your payment.">
            Please look again in 10 minutes before you try another one.
          </Notice>
        ) : data.enabled && stripeReady() && key ? (
          <PayForm
            token={token}
            publishableKey={key}
            amount={data.balance}
            cents={toCents(data.balance)}
            card={cardOffered ? { fee: data.card_fee, total: data.card_total ?? data.balance, others: data.cards_without_fee } : null}
          />
        ) : (
          <Notice kind="wait" title="Online payment isn't available right now.">
            <span className="pre">{company.payment_instructions}</span>
          </Notice>
        )}
      </div>
      <div className="card">
        <InvoiceDocument inv={invoice} lines={data.lines} company={company} billTo={data.bill_to} notes={data.notes} />
      </div>
    </div>
  );
}

function Notice({ kind, title, children }: { kind: "ok" | "wait"; title: string; children?: React.ReactNode }) {
  return (
    <div className={`pay-notice ${kind}`} role="status">
      <Icon name={kind === "ok" ? "check" : "alert"} />
      <div>
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
    </div>
  );
}
