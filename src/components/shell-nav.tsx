"use client";

import Form from "next/form";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";

type Item = { href: string; text: string; icon: IconName; also?: string[] };
const GROUPS: { name?: string; items: Item[] }[] = [
  { items: [{ href: "/", text: "Overview", icon: "overview" }] },
  {
    name: "Orders",
    items: [
      { href: "/orders", text: "Customer POs", icon: "order" },
      { href: "/brand-pos", text: "Brand POs", icon: "brandpo", also: ["/receive"] },
      { href: "/receivings", text: "Shipments", icon: "shipment" },
      { href: "/triage", text: "Triage", icon: "triage" },
      { href: "/back-orders", text: "Back orders", icon: "backorder" },
      { href: "/caps", text: "Ordering caps", icon: "cap" },
    ],
  },
  {
    name: "Money",
    items: [
      { href: "/invoices", text: "Invoices", icon: "invoice" },
      { href: "/payments", text: "Customer payments", icon: "payment" },
      { href: "/bills", text: "Upcoming bills", icon: "bill" },
      { href: "/store-payouts", text: "Store payouts", icon: "payout" },
      { href: "/profit", text: "Profit", icon: "profit" },
    ],
  },
  {
    name: "Records",
    items: [
      { href: "/customers", text: "Customers", icon: "customer" },
      { href: "/stores", text: "Stores", icon: "store" },
      { href: "/manufacturers", text: "Manufacturers", icon: "manufacturer" },
      { href: "/brands", text: "Brands and frames", icon: "brand" },
      { href: "/users", text: "Users", icon: "user" },
      { href: "/settings", text: "Settings", icon: "settings" },
    ],
  },
];

const under = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/** The frame around every page: sidebar, top bar and content. On small screens the sidebar slides in. */
export function ShellFrame({ who, children }: { who: ReactNode; children: ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const isOn = (i: Item) => (i.href === "/" ? path === "/" : [i.href, ...(i.also ?? [])].some((h) => under(path, h)));
  return (
    <div className="shell" onKeyDown={(e) => e.key === "Escape" && close()}>
      <aside id="side" className={open ? "side open" : "side"}>
        <Link className="logo" href="/" onClick={close}>
          {/* Dark background: the "for-dark" logo, per the brand guide. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/oasys-vision-two-color-for-dark.svg" alt="Oasys Vision" />
        </Link>
        <nav aria-label="Main">
          {GROUPS.map((g) => (
            <Fragment key={g.name ?? "top"}>
              {g.name && <div className="group">{g.name}</div>}
              {g.items.map((i) => (
                <Link
                  key={i.href}
                  href={i.href}
                  className={isOn(i) ? "on" : undefined}
                  aria-current={isOn(i) ? "page" : undefined}
                  onClick={close}
                >
                  <Icon name={i.icon} />
                  {i.text}
                </Link>
              ))}
            </Fragment>
          ))}
        </nav>
        {who}
      </aside>
      <button type="button" className={open ? "scrim open" : "scrim"} aria-label="Close menu" onClick={close} />
      <div>
        <header className="top">
          <button
            type="button"
            className="ghost menu-btn"
            aria-label="Menu"
            aria-expanded={open}
            aria-controls="side"
            onClick={() => setOpen(!open)}
          >
            <Icon name="menu" />
          </button>
          <Form className="search" action="/orders" role="search">
            <Icon name="search" />
            <input name="q" type="search" aria-label="Find an order by PO number" placeholder="Find a PO number" />
          </Form>
          <Link className="btn secondary" href="/receive" aria-label="Receive brand invoice">
            <Icon name="download" />
            <span>Receive brand invoice</span>
          </Link>
          <Link className="btn secondary" href="/orders/new" aria-label="Upload customer PO">
            <Icon name="upload" />
            <span>Upload customer PO</span>
          </Link>
        </header>
        <main className="main">{children}</main>
      </div>
    </div>
  );
}
