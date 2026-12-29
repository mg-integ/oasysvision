# Oasys Vision

Frame purchase tracking for Oasys Vision: partner stores, brands and dated discount rules, customer POs linked to
brand POs, pickups with partial deliveries and back orders, customer invoices, payments, store payouts and the
owner/partner profit split.

This is **stage 1**. It runs on **sample data only** until the system is approved for real orders.

Stack: Next.js (App Router, TypeScript) on Vercel, Supabase Postgres for data and logins.

## The order flow (23 December 2026)

1. **Upload the customer's PO** (Excel or CSV) and pick the store placing it. The customer's column names are
   remembered. One brand PO is made per brand, with our PO number (OV-PO-…).
2. **Download each brand PO's file**: columns removed, renamed and ordered by the store's rules for that brand,
   named with our PO number. Send it and mark the PO **Submitted**.
3. When the brand answers, mark the lines it can't send **Backordered** or **Discontinued**, then mark the PO
   **Confirmed**: every line not marked yet becomes **In stock**. Only lines marked Backordered count as back order.
4. **Upload the brand's invoice** (PDF, Excel or CSV) and match it to the open PO. Scan UPCs or brand codes, or
   check lines off (Select all). Lines tie to invoice lines by UPC or product code; a line tied by hand teaches the
   app that frame's brand codes. Checked lines are **Shipped**; once every line is, the PO is **Shipped**.
   The invoice's date, payment terms and total are read too and make its bill: **Upcoming bills** lists what is due
   and when, by brand. Split terms (Net 30, 60, 90) make one payment per date; terms that can't be read are asked
   for. Marking a bill paid records that the brand was paid; it doesn't change what we owe the store.
   The invoice number is needed only when no invoice file is uploaded. Until a shipment is invoiced, the owner or
   partner can tick received items (on the brand PO or the shipment) and move them back to not received.
   Anything scanned or invoiced that **isn't on the PO** goes to a Triage PO (OV-TR-…). On **Triage** each item gets
   a name, a label and the customer to bill; billing it makes the customer PO, brand PO and shipment behind the
   scenes, so it lands in To invoice. An invoice for no PO at all is received the same way ("Not for any PO").
5. **Invoice each shipment** (30-day terms). It is emailed to the customer as a PDF and shows **Emailed to customer**
   (see "Emailing invoices"). Then record the payment; the profit is split with the store.

Per frame: our cost is the brand invoice's net amount (or the price less the discount we get from the brand). The
customer pays the brand price less the discount we give them (both set per store and brand), plus our profit
(set per brand: a % of that discounted price, usually 5, or dollars per frame). Example: $100, 20% from Maui Jim,
15% to EZ, 5% profit: cost $80, EZ pays $85 + $4.25 = $89.25, profit $9.25. All three are copied onto each brand
PO and can be changed there until it is invoiced. The customer's own expected price (EZ's COST PRICE column) is
checked against ours and differences are flagged.

`supabase/sample-upgrade.sql` brings a database seeded before this flow up to its sample setup without removing
anything. `supabase/ez-contacts-brands.sql` adds every eyewear brand EZ Contacts lists (names only); run it after the
seed, and again whenever the list is updated.

## Online payments (Stripe)

Every invoice has a private pay link (`/pay/<token>`, no login) printed on the customer's copy. The customer pays the
whole balance by bank account (ACH, no fee) or credit card, with the card fee added to the total and shown before they
pay. A payment is recorded when Stripe confirms the money: at once for a card, after a few days for ACH.

- **Card fee**: the lowest of what Stripe charges us, 3% (Visa's limit) and the limits of our state and the ship-to state.
  Credit cards only. It is saved as the payment's card surcharge and is never profit. Rates and state limits are in
  **Settings**; they are not legal advice, so check them before turning this on.
- **Cards that can't carry the fee** (debit, prepaid, states that ban it) are refused unless Settings says to take them.
- **Disputes and refunds** made in Stripe are flagged on **Customer payments**; the recorded payment is left for a person.

Set up: add `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` (see
`.env.example`) to Vercel and redeploy. In Stripe, turn on ACH Direct Debit and cards, and add a webhook to
`https://<the app>/api/stripe/webhook` for `payment_intent.processing`, `.requires_action`, `.succeeded`,
`.payment_failed`, `.canceled`, `charge.dispute.created` and `charge.refunded`. Then turn it on in **Settings**.
Start with Stripe's test keys. The card fee uses a Stripe preview feature (`amount_details.surcharge`).

## How the money works (older typed-in flow, still available)

All money maths runs in Postgres functions (`supabase/migrations/…_money_and_workflow.sql`) in exact `numeric`.
The app only formats the results, which reach it as text.

| Step | Rule |
| --- | --- |
| Store's cost | List cost typed from the store's brand PO, less the discount rules in force on the **brand PO date**, applied one after another (20% then 10% off $100 = $72). Staff can override the discount with a required note. Volume minimums count every frame on the brand PO. |
| Customer price | List cost + the customer's markup in force on the **customer PO date**, rounded half-up to the cent. |
| Profit | Invoice before shipping and tax − the store's cost. Shipping and card surcharges are never profit. No sales tax is charged: every customer is a reseller. The brand's shipping and tax to the store are absorbed by the store. |
| Store payout | Terms in force on the customer PO date: % of profit, % of list cost, or a flat fee per frame. If the payout is more than the profit, the store is still paid and the line is flagged. |
| Owner / partner | Oasys Vision's share (profit − payout) is split by the dated owner/partner % (50/50 sample). The odd cent goes to the partner so the shares always add up. |
| Rebates | Count in profit only once received; split by the store's dated rebate share. (Tables only in stage 1.) |
| Returns, defects, unsold | A credit note sends the frames back to the store and reverses the store's cost and payout. |
| Price corrections | A credit note lowers revenue; a store paid a % of profit shares in it. |
| History | Every term used is copied onto the record it priced, so changing a rule never changes the past. An issued invoice's dates, shipping, notes and prices can be edited (its profit follows); every change is kept in the audit history. |

Stage 1 assumptions to confirm before go-live are listed in the pull request and in `docs/stage1-notes.md`.

## Set up

1. Create a Supabase project. In **Authentication → Providers**, keep Email enabled.
2. Apply the database: `npx supabase link --project-ref <ref>` then `npx supabase db push`.
   For sample data, run `supabase/seed.sql` in the SQL editor (or `npx supabase db reset` locally).
3. Copy `.env.example` to `.env.local` and fill in the project URL and publishable (anon) key. Set the same two
   variables in Vercel. Online payments and the mailbox need a few more (above and below); never commit real keys.
4. `npm install`, then `npm run dev`.
5. Create the first login in **Authentication → Users**, then give it the owner role in the SQL editor:
   `update public.profiles set role = 'owner' where email = 'you@example.com';`
   After that, the owner or partner adds people on the **Users** page.

Customers, stores, manufacturers, brands and frames can be marked **inactive**: they keep their history but are
refused on new orders, while orders already placed carry on. A customer, store or brand can be deleted (owner and
partner only) while no order or payment uses it; its own set-up, such as frames and store accounts, goes with it.

**Ordering caps** (`/caps`, also on each store and brand page): how many pieces may be ordered from a store's account
with a brand, per calendar month (the owner or partner can change it to week, quarter or year). A brand PO counts from
the day it is submitted; discontinued and cancelled pieces come off. A PO that would go over is held, file included,
until someone allows it with a note, which is kept on the PO. No cap means no limit.

Roles: **owner** and **partner** (everything, including the owner/partner split, company details and roles),
**staff** (day-to-day work), **store viewer** (read-only: its own cost, payout and paid status; screens in stage 3).
Row-level security is on for every table; orders, invoices, profit and payments can only be written through the
database functions.

**Users** (`/users`): the owner or partner adds a person with a role. The app emails them a link (7 days, one use) to
set their own password; "Send password link" does the same (1 day) for someone who forgot theirs. Removing access works
at once and keeps the person's name on their past work. There is always at least one owner who can sign in. This needs
`SUPABASE_SERVICE_ROLE_KEY` and the mailbox below.

## Emailing invoices

Issuing an invoice emails it to the customer's address from the office mailbox. Settings has the switch for this; an
invoice can also be sent, or sent again, from its own page. Every try is kept in `invoice_emails`, and a failed one
never undoes the invoice. Placeholder addresses such as `ap@example.com` are refused.

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASSWORD` in Vercel (see `.env.example`). For Google Workspace,
turn on 2-Step Verification for the mailbox and create an app password for it. Until these are set, nothing is sent.

## Tests

- `npm run test:db`: the five tests from the brief plus returns, losses, card surcharges, overrides, invoice edits,
  audit history and the security rules, against a throwaway database. Needs a Postgres 16 server
  (`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`); see `.github/workflows/ci.yml`.
- `npm test`: unit tests for money formatting.
- `npm run typecheck`, `npm run lint`, `npm run build`.
