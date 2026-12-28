export function ManufacturerFields({ m }: { m?: Record<string, string | null> }) {
  return (
    <>
      <div className="row">
        <label>
          Name
          <input name="name" defaultValue={m?.name ?? ""} required />
        </label>
        <label>
          Contact
          <input name="contact_name" defaultValue={m?.contact_name ?? ""} />
        </label>
        <label>
          Email
          <input name="email" type="email" defaultValue={m?.email ?? ""} />
        </label>
        <label>
          Phone
          <input name="phone" defaultValue={m?.phone ?? ""} />
        </label>
      </div>
      <label>
        Notes
        <textarea name="notes" defaultValue={m?.notes ?? ""} />
      </label>
    </>
  );
}
