# Oasys Vision

Frame purchase tracking for Oasys Vision: partner stores, brands and dated discount rules, customer POs linked to
brand POs, pickups with partial deliveries and back orders, customer invoices, payments, store payouts and the
owner/partner profit split.

This is **stage 1**. It runs on **sample data only** until the system is approved for real orders.

Stack: Next.js (App Router, TypeScript) on Vercel, Supabase Postgres for data and logins.

## How the money works

All money maths runs in Postgres functions (`supabase/migrations/…_money_and_workflow.sql`) in exact `numeric`.
The app only formats the results, which reach it as text.

| Step | Rule |
| --- | --- |
| Store's cost | List cost typed from the store's brand PO, less the discount rules in force on the **brand PO date**, applied one after another (20% then 10% off $100 = $72). Staff can override the discount with a required note. Volume minimums count every frame on the brand PO. |
| Customer price | List cost + the customer's markup in force on the **customer PO date**, rounded half-up to the cent. |
| Profit | Invoice before shipping and tax − the store's cost. Shipping, sales tax and card surcharges are never profit. The brand's shipping and tax to the store are absorbed by the store. |
| Store payout | Terms in force on the customer PO date: % of profit, % of list cost, or a flat fee per frame. If the payout is more than the profit, the store is still paid and the line is flagged. |
| Owner / partner | Oasys Vision's share (profit − payout) is split by the dated owner/partner % (50/50 sample). The odd cent goes to the partner so the shares always add up. |
| Rebates | Count in profit only once received; split by the store's dated rebate share. (Tables only in stage 1.) |
| Returns, defects, unsold | A credit note sends the frames back to the store and reverses the store's cost and payout. |
| Price corrections | A credit note lowers revenue; a store paid a % of profit shares in it. |
| History | Every term used is copied onto the record it priced, so changing a rule never changes the past. Issued invoices, credit notes and profit lines can't be edited or deleted. |

Stage 1 assumptions to confirm before go-live are listed in the pull request and in `docs/stage1-notes.md`.

## Set up

1. Create a Supabase project. In **Authentication → Providers**, keep Email enabled.
2. Apply the database: `npx supabase link --project-ref <ref>` then `npx supabase db push`.
   For sample data, run `supabase/seed.sql` in the SQL editor (or `npx supabase db reset` locally).
3. Copy `.env.example` to `.env.local` and fill in the project URL and publishable (anon) key. Set the same two
   variables in Vercel. No other keys are needed; never commit real keys.
4. `npm install`, then `npm run dev`.
5. Create the first login in **Authentication → Users**, then give it the owner role in the SQL editor:
   `update public.profiles set role = 'owner' where email = 'you@example.com';`
   After that, the owner or partner sets roles on the **Settings** page. New logins have no access until given a role.

Roles: **owner** and **partner** (everything, including the owner/partner split, company details and roles),
**staff** (day-to-day work), **store viewer** (read-only: its own cost, payout and paid status; screens in stage 3).
Row-level security is on for every table; orders, invoices, profit and payments can only be written through the
database functions.

## Tests

- `npm run test:db`: the five tests from the brief plus returns, losses, card surcharges, overrides, tax exemption,
  audit history and the security rules, against a throwaway database. Needs a Postgres 16 server
  (`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`); see `.github/workflows/ci.yml`.
- `npm test`: unit tests for money formatting.
- `npm run typecheck`, `npm run lint`, `npm run build`.
