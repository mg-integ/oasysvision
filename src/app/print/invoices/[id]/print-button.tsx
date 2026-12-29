"use client";

import { useRouter } from "next/navigation";

/** Prints or saves the invoice, then goes back to the Invoices tab once the print window closes. */
export function PrintButton() {
  const router = useRouter();
  const print = () => {
    // Phones and tablets say printing is over as soon as it starts, so leaving then would print the wrong page.
    if (window.matchMedia("(pointer: fine)").matches) {
      window.addEventListener("afterprint", () => router.push("/invoices"), { once: true });
    }
    window.print();
  };
  return <button onClick={print}>Print or save as PDF</button>;
}
