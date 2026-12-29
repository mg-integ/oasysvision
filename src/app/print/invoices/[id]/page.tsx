import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { InvoiceDocument } from "@/components/invoice-document";
import { requireInternal } from "@/lib/auth";
import { invoiceTitle, loadInvoice } from "@/lib/invoice-data";
import { PrintButton } from "./print-button";

export async function generateMetadata({ params }: PageProps<"/print/invoices/[id]">): Promise<Metadata> {
  const { id } = await params;
  return { title: { absolute: await invoiceTitle(id) } };
}

// The customer's copy, for printing or saving as PDF. No cost or profit.
export default function PrintInvoice(props: PageProps<"/print/invoices/[id]">) {
  return (
    <Suspense>
      <PrintInvoiceBody {...props} />
    </Suspense>
  );
}

async function PrintInvoiceBody({ params }: PageProps<"/print/invoices/[id]">) {
  await requireInternal();
  const { id } = await params;
  const data = await loadInvoice(id);
  if (!data) notFound();
  return (
    <div className="sheet">
      <div>
        <div className="noprint sheet-bar">
          <PrintButton />
          <Link className="btn secondary" href="/invoices">
            Save and close
          </Link>
        </div>
        <InvoiceDocument inv={data.inv} lines={data.lines} company={data.company} billTo={data.billTo} notes={data.notes} payUrl={data.payUrl} />
      </div>
    </div>
  );
}
