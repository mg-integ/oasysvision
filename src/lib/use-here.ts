"use client";

import { usePathname, useSearchParams } from "next/navigation";

/** This page's address with its filters, without the message left by the last save. */
export function useHere(): string {
  const pathname = usePathname();
  const params = new URLSearchParams(useSearchParams());
  params.delete("ok");
  params.delete("error");
  return params.size ? `${pathname}?${params}` : pathname;
}
