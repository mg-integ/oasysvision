"use client";

// A list of records with checkboxes: tick several and mark them active or inactive together. The controls sit
// above the list and stay in view while it scrolls. Used for customers, stores, manufacturers, brands and frames.

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { setActive, setBrandManufacturer } from "@/app/(app)/record-actions";
import { NOUNS, type ListKind } from "@/lib/records";
import { SubmitButton } from "./submit-button";
import { Empty, Table } from "./ui";

export type PickRow = {
  id: string;
  name: string;
  active: boolean;
  /** Everything the search box looks through. */
  search: string;
  cells: ReactNode[];
};

type Show = "active" | "inactive" | "all";

export function PickList({
  kind,
  columns,
  rows,
  manufacturers,
}: {
  kind: ListKind;
  columns: { label: string; num?: boolean; act?: boolean }[];
  rows: PickRow[];
  /** Brands only: also offer setting the manufacturer of the ticked brands. */
  manufacturers?: { id: string; name: string }[];
}) {
  const pathname = usePathname();
  const param = useSearchParams().get("show");
  const show: Show = param === "inactive" || param === "all" ? param : "active";
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const [one, many] = NOUNS[kind];
  const here = show === "active" ? pathname : `${pathname}?show=${show}`;
  const activeCount = rows.filter((r) => r.active).length;
  const inTab = rows.filter((r) => show === "all" || r.active === (show === "active"));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = inTab.filter((r) => words.every((w) => r.search.toLowerCase().includes(w)));
  // Ticks survive a search, so several searches can build up one selection.
  const picked = inTab.filter((r) => selected.has(r.id));
  const visiblePicked = visible.filter((r) => selected.has(r.id)).length;
  const none = picked.length === 0;

  function toggle(ids: string[], on: boolean) {
    setSelected((s) => {
      const next = new Set(s);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  const tab = (value: Show, text: string, n: number) => (
    <Link
      href={value === "active" ? pathname : `${pathname}?show=${value}`}
      scroll={false}
      className={show === value ? "on" : undefined}
      aria-current={show === value ? "page" : undefined}
      onClick={() => setSelected(new Set())}
    >
      {text} {n}
    </Link>
  );
  const chosen = (
    <>
      <input type="hidden" name="here" value={here} />
      {picked.map((r) => (
        <input key={r.id} type="hidden" name="id" value={r.id} />
      ))}
    </>
  );

  return (
    <>
      <div className="tabs">
        {tab("active", "Active", activeCount)}
        {tab("inactive", "Inactive", rows.length - activeCount)}
        {tab("all", "All", rows.length)}
      </div>
      <div className="pickbar" role="group" aria-label={`Change the selected ${many}`}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Find ${many}`}
          aria-label={`Find ${many}`}
        />
        <span role="status">{none ? `Tick ${many} to change them` : `${picked.length} selected`}</span>
        <form action={setActive}>
          <input type="hidden" name="kind" value={kind} />
          {chosen}
          {show !== "inactive" && (
            <SubmitButton className="secondary small" name="active" value="false" disabled={none}>
              Mark inactive
            </SubmitButton>
          )}
          {show !== "active" && (
            <SubmitButton className="secondary small" name="active" value="true" disabled={none}>
              Mark active
            </SubmitButton>
          )}
        </form>
        {manufacturers && manufacturers.length > 0 && (
          <form action={setBrandManufacturer}>
            {chosen}
            <select name="manufacturer_id" aria-label="Manufacturer for the selected brands" defaultValue="" required disabled={none}>
              <option value="" disabled>
                Manufacturer…
              </option>
              {manufacturers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
              <option value="none">No manufacturer</option>
            </select>
            <SubmitButton className="secondary small" disabled={none}>
              Set
            </SubmitButton>
          </form>
        )}
        {!none && (
          <button type="button" className="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        )}
      </div>
      {visible.length ? (
        <Table>
          <thead>
            <tr>
              <th className="tick">
                <input
                  type="checkbox"
                  aria-label={`Select all ${many} shown`}
                  checked={visiblePicked === visible.length}
                  ref={(el) => {
                    if (el) el.indeterminate = visiblePicked > 0 && visiblePicked < visible.length;
                  }}
                  onChange={(e) =>
                    toggle(
                      visible.map((r) => r.id),
                      e.target.checked,
                    )
                  }
                />
              </th>
              {columns.map((c) => (
                <th key={c.label} className={c.num ? "num" : undefined}>
                  {c.act ? <span className="sr-only">{c.label}</span> : c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id} className={selected.has(r.id) ? "picked" : undefined}>
                <td className="tick">
                  <input
                    type="checkbox"
                    checked={selected.has(r.id)}
                    onChange={(e) => toggle([r.id], e.target.checked)}
                    aria-label={`Select ${r.name}`}
                  />
                </td>
                {r.cells.map((cell, i) => (
                  <td key={columns[i].label} className={columns[i].num ? "num" : columns[i].act ? "act" : undefined}>
                    {cell}
                    {i === 0 && show === "all" && !r.active && (
                      <>
                        {" "}
                        <span className="badge warn">Inactive</span>
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Empty>
          {words.length ? `No ${show === "all" ? "" : `${show} `}${many} match “${query.trim()}”.` : rows.length ? `No ${show} ${many}.` : `No ${many} yet. Add the first ${one} to start.`}
        </Empty>
      )}
    </>
  );
}
