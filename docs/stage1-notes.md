# Stage 1 notes

## Simpler flow (23 December 2026)

The owner described the real day-to-day flow; it replaces older decisions where they differ (see the README).
Decided by the owner:

- Profit is added on the customer's discounted price: $100 less 15% = $85, + 5% = $89.25.
- Profit is set per brand, as a % (almost always 5) or a dollar amount per frame.
- The brand invoice shows both the price and the net; the app reads both and flags a discount that differs from
  the store's usual one. Our cost is what the brand actually charged (net amounts are rounded per line and the
  discount can differ by line).
- EZ's COST PRICE column is what they expect to pay before our profit; it is checked, not used for pricing.
- Each shipment gets its own invoice with 30-day terms.
- Brand invoices may be PDFs with product codes and no UPCs. Lines match by UPC, by a code found in the
  customer's row, or by hand; the codes are then remembered on the frame.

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
- No sales tax on any invoice: every customer is a reseller (owner, 28 December 2026).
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

## Deleting records (25 December 2026)

The owner asked to be able to delete POs, invoices and the rest. This replaces the older rule that issued
invoices and payments could only be corrected.

- A record takes what was made from it: customer PO, brand POs, shipments, invoices, credit notes.
- A customer payment or store payout stops the delete; it has to be deleted first, on its own.
- Deleting a brand PO keeps the customer PO's frames; the brand PO can be created again from the customer PO.
- Only the owner and partner can delete. Numbers are not reused, and deleted rows stay in the audit history.

## Upcoming bills (28 December 2026)

The owner asked for payment terms to be read from the brand's invoice, and a dashboard of upcoming bills like the
one for customer invoices.

- One bill per brand invoice and store account. An invoice received in several goes, or covering several POs, stays
  one bill.
- The store pays the brand (order flow in the brief), so a bill is on the store's account. Its cost is also part of
  what we owe the store under Store payouts; the two are not added together anywhere.
- The amount is the invoice's printed total, freight and tax included. Without one it is the cost of what was received.
- A printed due date wins over the terms, except for split terms. "Prepaid" and "due on receipt" fall due on the
  invoice date. Early-payment discounts (2% 10) are not used.
- Invoices without readable terms use the brand's usual terms (set on the brand's page), for a person to confirm.
- A bill marked paid has to be marked unpaid before its shipment can be deleted.

## Confirming POs and taking received items back (28 December 2026)

Asked for by the owner:

- Marking a brand PO Confirmed makes every line In stock except those already Backordered or Discontinued.
- No brand invoice number is needed once the invoice file is uploaded.
- Customer POs and brand POs are listed by status, in the order it happens: New, Submitted, Confirmed, Partially
  shipped, Shipped, Closed. A customer PO is as far along as its slowest brand PO.
- Received items can be moved back as if they never arrived. The line gets the status it had before.
- Uploaded files open in the app.

Chosen while building:

- "Back order" counts only lines marked Backordered. Before, every frame still to arrive was counted.
- Items already on a customer invoice can't be moved back until that invoice is deleted.
- Moving items back is for the owner and partner, like deleting. When the last item of a shipment goes back, the
  shipment and its uploaded brand invoice go too.

## Editing invoices (28 December 2026)

The owner asked to edit issued invoices. This replaces the older rule that only a credit note could correct one.

- Dates, shipping, notes and the price of each frame can change. Quantities follow what was received.
- Profit, the store's payout and the owner/partner split are worked out again from the new price.
- A price can't change once the line has a credit note, or once the store was paid an amount that would change.
- The total can't go below what the customer has already paid or been credited.
- The sales tax tables and columns stay in the database, unused, so older invoices still add up.

## Discounts per store and brand (28 December 2026)

- The discount we get and the one the customer gets are set in one table on each store's page and each brand's page.
- A discount changed on a brand PO is also saved as that store's discount for that brand, for the POs made after it.
  POs already made, and invoices, are not repriced. Profit changed on a PO stays on that PO.

## Triage (28 December 2026)

Asked for by the owner: items the brand invoiced that aren't on the PO are scanned in while receiving, land in a
Triage PO, and are labeled and marked with who to bill there.

Chosen while building:

- One Triage PO per receiving, numbered OV-TR-…. It never changes the PO that was being received.
- A billed item is priced like the brand's other frames through that store (store discounts, brand profit). It goes on a
  customer PO numbered after the Triage PO, or on the PO number typed in, and then into To invoice.
- Triage items are part of the brand's bill from the start, whether or not a customer is ever billed.
- Billed items count towards the ordering cap once billed, but the cap doesn't stop them: they already arrived.
- Closing without billing keeps the item and the bill. Deleting (owner and partner) is for scanning mistakes.
- Billed items can come back to triage until they are invoiced (owner and partner).
