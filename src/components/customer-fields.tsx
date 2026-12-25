type Customer = Record<string, string | number | boolean | null>;

export function CustomerFields({ c }: { c?: Customer }) {
  const v = (k: string) => (c?.[k] ?? "") as string;
  return (
    <>
      <div className="row">
        <label>
          Company name
          <input name="company_name" defaultValue={v("company_name")} required />
        </label>
        <label>
          Contact
          <input name="contact_name" defaultValue={v("contact_name")} />
        </label>
        <label>
          Email
          <input name="email" type="email" defaultValue={v("email")} />
        </label>
        <label>
          Phone
          <input name="phone" defaultValue={v("phone")} />
        </label>
      </div>
      <div className="row">
        <label>
          Billing address
          <textarea name="billing_address" defaultValue={v("billing_address")} />
        </label>
        <label>
          Shipping address
          <textarea name="shipping_address" defaultValue={v("shipping_address")} />
        </label>
      </div>
      <div className="row">
        <label>
          Ship-to state
          <input name="ship_to_state" maxLength={2} defaultValue={v("ship_to_state")} placeholder="NY" />
        </label>
        <label>
          Payment terms (days)
          <input name="payment_terms_days" type="number" min={0} defaultValue={(c?.payment_terms_days as number) ?? 30} />
        </label>
        <label>
          Tax ID
          <input name="tax_id" defaultValue={v("tax_id")} />
        </label>
        <label>
          Resale certificate number
          <input name="resale_certificate_number" defaultValue={v("resale_certificate_number")} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" name="resale_exempt" defaultChecked={!!c?.resale_exempt} /> Exempt from sales tax (resale certificate).
        Leave off until the accountant confirms.
      </label>
    </>
  );
}
