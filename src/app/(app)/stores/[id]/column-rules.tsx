"use client";

// Which columns of the customer's PO go into the file for this brand, renamed and in what order.
// Saved as [{from, to}] in output order; an empty list means send every column unchanged.

import { Icon } from "@/components/icons";
import { Table } from "@/components/ui";
import { useState } from "react";

type Row = { from: string; to: string; keep: boolean };

export function ColumnRules({ name, saved, known }: { name: string; saved: { from: string; to: string }[]; known: string[] }) {
  const [rows, setRows] = useState<Row[]>(() => {
    const listed = saved.map((r) => ({ from: r.from, to: r.to || r.from, keep: true }));
    // With no rules yet, every column is sent; otherwise unlisted columns are removed.
    const rest = known.filter((h) => !saved.some((r) => r.from === h)).map((h) => ({ from: h, to: h, keep: saved.length === 0 }));
    return [...listed, ...rest];
  });
  const [extra, setExtra] = useState("");

  const kept = rows.filter((r) => r.keep);
  const unchanged = rows.length > 0 && rows.every((r) => r.keep && r.to === r.from) && saved.length === 0;
  const value = unchanged ? [] : kept.map((r) => ({ from: r.from, to: r.to.trim() || r.from }));

  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: number) =>
    setRows((rs) => {
      const j = i + d;
      if (j < 0 || j >= rs.length) return rs;
      const next = [...rs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  return (
    <div>
      <input type="hidden" name={name} value={JSON.stringify(value)} />
      {rows.length === 0 ? (
        <p className="note">No customer PO uploaded through this store yet, so no columns are known. Every column is sent as it is.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <th>Send</th>
              <th>Customer&apos;s column</th>
              <th>Name in the brand&apos;s file</th>
              <th>Order</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.from} className={r.keep ? "" : "muted"}>
                <td>
                  <input
                    type="checkbox"
                    checked={r.keep}
                    onChange={(e) => update(i, { keep: e.target.checked })}
                    aria-label={`Send ${r.from}`}
                  />
                </td>
                <td>{r.from}</td>
                <td>
                  <input
                    value={r.to}
                    disabled={!r.keep}
                    onChange={(e) => update(i, { to: e.target.value })}
                    aria-label={`New name for ${r.from}`}
                  />
                </td>
                <td>
                  <button type="button" className="secondary small" onClick={() => move(i, -1)} aria-label="Move up">
                    <Icon name="up" />
                  </button>{" "}
                  <button type="button" className="secondary small" onClick={() => move(i, 1)} aria-label="Move down">
                    <Icon name="down" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <div className="row" style={{ marginTop: 14 }}>
        <label>
          Add a column name
          <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="As it appears in the customer's file" />
        </label>
        <div>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              const h = extra.trim();
              if (h && !rows.some((r) => r.from === h)) setRows((rs) => [...rs, { from: h, to: h, keep: true }]);
              setExtra("");
            }}
          >
            Add
          </button>
        </div>
      </div>
      <p className="note">
        {value.length === 0 ? "Every column is sent as it is." : `${value.length} columns sent; unticked columns are removed.`}
      </p>
    </div>
  );
}
