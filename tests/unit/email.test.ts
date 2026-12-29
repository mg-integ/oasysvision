import assert from "node:assert/strict";
import { test } from "node:test";
import { invoiceEmail, mailError, parseRecipients, unknownField, userLinkEmail } from "../../src/lib/email";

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
  invoice_number: "1001", invoice_date: "2026-12-25", due_date: "2027-01-24", customer: "Shop", customer_po_number: "PO <7>",
  subtotal: "100.00", shipping_amount: "0.00", tax_rate_pct: "0", tax_amount: "0.00", total: "100.00", paid: "0.00", credited: "0.00",
  balance: "1100.00",
};

test("the email states what is owed, and typed text can't become HTML", () => {
  const mail = invoiceEmail(inv, null);
  assert.equal(mail.subject, "Invoice 1001 from Oasys Vision, PO PO <7>");
  assert.match(mail.text, /Due date: Jan 24, 2027\nInvoice total: \$100\.00\nBalance due: \$1,100\.00/);
  assert.match(mail.html, /PO &lt;7&gt;/);
  assert.doesNotMatch(mail.text, /Pay online/);
  assert.match(invoiceEmail(inv, null, { payUrl: "https://x.co/pay/1" }).html, /href="https:\/\/x\.co\/pay\/1"[^>]*>Review and pay/);
  const paid = invoiceEmail({ ...inv, balance: "0.00" }, null, { payUrl: "https://x.co/pay/1" });
  assert.match(paid.text, /paid in full/);
  assert.doesNotMatch(paid.html, /Review and pay/);
});

test("mail server errors read plainly", () => {
  assert.match(mailError({ code: "EAUTH", response: "535" }), /refused the sign-in/);
  assert.match(mailError({ code: "ETIMEDOUT" }), /couldn't be reached/);
});

test("the wording from Settings is filled in", () => {
  const company = { company_name: "Oasys Vision", address: null, email: null, payment_instructions: null, logo_path: "" };
  const mail = invoiceEmail(inv, {
    ...company,
    invoice_email_subject: "{Company}: {amount due} by {due date}",
    invoice_email_message: "Hi {customer} <b>",
    invoice_email_closing: "Bye",
  });
  assert.equal(mail.subject, "Oasys Vision: $1,100.00 by Jan 24, 2027");
  assert.match(mail.text, /^Hi Shop <b>\n[^]*\nBye$/);
  assert.match(mail.html, /Hi Shop &lt;b&gt;/);
  assert.match(invoiceEmail(inv, { ...company, invoice_email_message: "x" }, { message: "Just this once" }).text, /^Just this once/);
  assert.equal(unknownField("{PO Number} {total}"), "{total}");
  assert.equal(unknownField("{po number}"), null);
});

test("the password link email carries the link, and a name can't become HTML", () => {
  const mail = userLinkEmail({ name: "<b>Al</b>", addedBy: "Matti", url: "https://x.co/welcome/abc", isNew: true, days: 7 });
  assert.match(mail.text, /Matti added you[^]*https:\/\/x\.co\/welcome\/abc[^]*7 days/);
  assert.match(mail.html, /href="https:\/\/x\.co\/welcome\/abc"/);
  assert.match(mail.html, /&lt;b&gt;Al/);
  assert.match(userLinkEmail({ name: "Al", addedBy: "Matti", url: "u", isNew: false, days: 1 }).text, /new password[^]*for 1 day\./);
});
