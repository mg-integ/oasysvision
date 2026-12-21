"use client";

import { useState } from "react";

type Option = { id: string; name: string };
type Line = { key: number; frame_id: string; quantity: string; store_id: string };

/** Order lines typed by hand (file upload comes in stage 3). Sent to the server as JSON. */
export function OrderLines({ frames, stores }: { frames: Option[]; stores: Option[] }) {
  const [lines, setLines] = useState<Line[]>([{ key: 1, frame_id: "", quantity: "", store_id: "" }]);
  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const payload = lines
    .filter((l) => l.frame_id && l.store_id && Number(l.quantity) > 0)
    .map((l) => ({ frame_id: l.frame_id, store_id: l.store_id, quantity: Number.parseInt(l.quantity, 10) }));

  return (
    <div>
      <input type="hidden" name="lines" value={JSON.stringify(payload)} />
      <table>
        <thead>
          <tr>
            <th>Frame</th>
            <th>Quantity</th>
            <th>Store that places it</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key}>
              <td>
                <select value={l.frame_id} onChange={(e) => update(l.key, { frame_id: e.target.value })} required aria-label="Frame">
                  <option value="">Choose a frame…</option>
                  {frames.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input
                  className="qty"
                  type="number"
                  min={1}
                  value={l.quantity}
                  onChange={(e) => update(l.key, { quantity: e.target.value })}
                  required
                  aria-label="Quantity"
                />
              </td>
              <td>
                <select value={l.store_id} onChange={(e) => update(l.key, { store_id: e.target.value })} required aria-label="Store">
                  <option value="">Choose a store…</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                {lines.length > 1 && (
                  <button type="button" className="secondary small" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                    Remove
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button
        type="button"
        className="secondary small"
        style={{ marginTop: 8 }}
        onClick={() => setLines((ls) => [...ls, { key: Math.max(...ls.map((x) => x.key)) + 1, frame_id: "", quantity: "", store_id: "" }])}
      >
        Add line
      </button>
      <p className="note">To split a frame across stores, add one line per store.</p>
    </div>
  );
}
