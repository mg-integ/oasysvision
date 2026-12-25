import { notFound } from "next/navigation";
import { Suspense } from "react";
import { InvoiceDocument } from "@/components/invoice-document";
import { requireInternal } from "@/lib/auth";
import { loadInvoice } from "@/lib/invoice-data";
import { PrintButton } from "./print-button";

export const metadata = { title: "Invoice" };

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
        <div className="noprint" style={{ marginBottom: 32 }}>
          <PrintButton />
        </div>
        <InvoiceDocument inv={data.inv} lines={data.lines} company={data.company} billTo={data.billTo} notes={data.notes} />
      </div>
    </div>
  );
}
