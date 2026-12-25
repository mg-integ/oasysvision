// Compare keys for UPCs and brand product codes. Kept free of server-only imports so the scan box can use it.

/** Letters and digits only, upper case; a UPC (8-14 digits) also loses leading zeros, which Excel drops. */
export function codeKey(s: string): string {
  const k = s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^\d{8,14}$/.test(k) ? k.replace(/^0+/, "") : k;
}
