import assert from "node:assert/strict";
import { test } from "node:test";
import { invoiceEmail, mailError, parseRecipients } from "../../src/lib/email";

test("recipients: several addresses, no repeats", () => {
  assert.deepEqual(parseRecipients("ap@shop.com; buyer@shop.co.uk, ap@shop.com"), { to: ["ap@shop.com", "buyer@shop.co.uk"] });
});

test("recipients: missing, mistyped and placeholder addresses are refused", () => {
  assert.match((parseRecipients(null) as { error: string }).error, /no email/);
  assert.match((parseRecipients("ap@shop") as { error: string }).error, /not an email/);
  for (const a of ["ap@example.com", "ap@ez.example", "ap@shop.test"]) {
    assert.match((parseRecipients(a) as { error: string }).error, /placeholder/);
  }
  assert.deepEqual(parseRecipients("ap@myexample.com"), { to: ["ap@myexample.com"] });
});

const inv = {
  invoice_number: "OV-INV-1001", invoice_date: "2026-12-25", due_date: "2027-01-24", customer: "Shop", customer_po_number: "PO <7>",
  subtotal: "100.00", shipping_amount: "0.00", tax_rate_pct: "0", tax_amount: "0.00", total: "100.00", paid: "0.00", credited: "0.00",
  balance: "1100.00",
};

test("the email states what is owed, and typed text can't become HTML", () => {
  const mail = invoiceEmail(inv, null);
  assert.equal(mail.subject, "Invoice OV-INV-1001 from Oasys Vision, PO PO <7>");
  assert.match(mail.text, /Amount due: \$1,100\.00\nPayment due: Jan 24, 2027/);
  assert.match(mail.html, /PO &lt;7&gt;/);
  assert.doesNotMatch(mail.text, /Pay online/);
  assert.match(invoiceEmail(inv, null, null, "https://x.co/pay/1").text, /Pay online: https:\/\/x\.co\/pay\/1/);
  assert.match(invoiceEmail({ ...inv, balance: "0.00" }, null).text, /paid in full/);
});

test("mail server errors read plainly", () => {
  assert.match(mailError({ code: "EAUTH", response: "535" }), /refused the sign-in/);
  assert.match(mailError({ code: "ETIMEDOUT" }), /couldn't be reached/);
});
