"use client";

import { useState, useTransition } from "react";
import { addShippingMethod, deleteShippingMethod } from "@/app/(app)/shipment-actions";
import { Icon } from "./icons";
import { Modal } from "./modal";

export type ShippingMethod = { id: string; name: string };

/** The shipping method drop-down, with its list editable in place so a half-filled form is not lost. */
export function MethodPicker({ methods, initial = "" }: { methods: ShippingMethod[]; initial?: string }) {
  const [method, setMethod] = useState(initial);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  // A shipment keeps the name of a method that was deleted since.
  const names = methods.map((m) => m.name);
  if (method && !names.includes(method)) names.unshift(method);

  function add() {
    start(async () => {
      const r = await addShippingMethod(name);
      setError(r.error ?? null);
      if (r.error) return;
      setMethod(name.trim());
      setName("");
    });
  }
  function remove(m: ShippingMethod) {
    start(async () => {
      const r = await deleteShippingMethod(m.id);
      setError(r.error ?? null);
      if (!r.error && method === m.name && m.name !== initial) setMethod("");
    });
  }

  return (
    <div className="method">
      <label>
        Shipping method
        <select name="shipping_method" value={method} onChange={(e) => setMethod(e.target.value)} required>
          <option value="">Choose…</option>
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <Modal secondary trigger="Add or delete" title="Shipping methods">
        <div className="form">
          <div className="row">
            <label>
              New method
              <input
                value={name}
                placeholder="Such as UPS 2nd Day Air"
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  // This dialog sits inside the shipment's form: Enter must add the method, not send the form.
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  if (!busy) add();
                }}
              />
            </label>
            <button type="button" onClick={add} disabled={busy || !name.trim()}>
              Add method
            </button>
          </div>
          {error && (
            <p className="warn" role="alert">
              {error}
            </p>
          )}
          {methods.length > 0 ? (
            <ul className="methods">
              {methods.map((m) => (
                <li key={m.id}>
                  {m.name}
                  <button type="button" className="ghost danger" aria-label={`Delete ${m.name}`} title="Delete" disabled={busy} onClick={() => remove(m)}>
                    <Icon name="trash" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="note">No methods yet.</p>
          )}
          <p className="note">Shipments already made keep their method when you delete it here.</p>
        </div>
      </Modal>
    </div>
  );
}
