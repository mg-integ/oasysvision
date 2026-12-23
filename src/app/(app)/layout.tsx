import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireInternal } from "@/lib/auth";
import { label } from "@/lib/format";
import { signOut } from "@/app/login/actions";

// Every page here is per-user and live, so the whole shell renders at request time inside Suspense.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<div className="main sub">Loading…</div>}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: ReactNode }) {
  const profile = await requireInternal();
  return (
    <div className="shell">
      <aside className="side">
        {/* Two-colour logo on a light background, per the brand guide. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/oasys-vision-two-color.svg" alt="Oasys Vision" />
        <nav>
          <Link href="/">Overview</Link>
          <div className="group">Orders</div>
          <Link href="/orders">Customer POs</Link>
          <Link href="/brand-pos">Brand POs</Link>
          <Link href="/orders/new">Upload customer PO</Link>
          <Link href="/receive">Receive brand invoice</Link>
          <Link href="/receivings">Shipments</Link>
          <Link href="/back-orders">Back orders</Link>
          <div className="group">Money</div>
          <Link href="/invoices">Invoices</Link>
          <Link href="/payments">Customer payments</Link>
          <Link href="/store-payouts">Store payouts</Link>
          <Link href="/profit">Profit</Link>
          <div className="group">Records</div>
          <Link href="/customers">Customers</Link>
          <Link href="/stores">Stores</Link>
          <Link href="/brands">Brands and frames</Link>
          <Link href="/settings">Settings</Link>
        </nav>
        <div className="who">
          {profile.full_name ?? profile.email}
          <br />
          {label(profile.role)}
          <form action={signOut} style={{ marginTop: 8 }}>
            <button className="secondary small">Sign out</button>
          </form>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
