# Stage 1 notes

## Owner decisions made while building (21 December 2026)

- The brand's shipping and tax on its invoice to the store are absorbed by the store. They are recorded on each
  pickup for reference only.
- A volume discount's minimum counts every frame on the whole brand PO.
- A price-correction credit note lowers the payout of a store paid a % of profit (a $10 credit at 50% lowers its
  payout by $5). Stores on % of list cost or a flat fee are not affected.

## Assumptions kept from the plan

- USD only; each invoice line rounds half-up to the cent.
- A store's payout falls due once the customer pays the invoice (`v_store_balances.due_now`).
- The owner/partner split saved on an order line is the one in force on the customer PO date.
- Sales tax applies to frames only, not to shipping, at the ship-to state's rate on the invoice date.
- When a store is paid a % of profit and the line makes a loss, its payout is $0 (never negative) and the line is flagged.
- Rebate splits use the store's rebate share and the owner/partner split in force at the end of the rebate period
  (rebate screens come in stage 2; confirm then).

## Needed before go-live

- Owner/partner split (50/50 sample until set).
- Each store's payout method, rate and rebate share.
- Starting brands, stores, frames and monthly volume.
- Real sales tax rates (the seeded rates are samples).
- Whether customers with a resale certificate are exempt from sales tax (flag is off by default).
- Company address and payment instructions for invoices.

## Left for later stages (from the plan)

- Stage 2: rebate screens, returns, inventory, monthly statements, dashboard, Excel export, emailing invoices.
- Stage 3: file upload for POs and invoices (with a person confirming extracted data), barcode scanning, store
  screens, accounting export.
