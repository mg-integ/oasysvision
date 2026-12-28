// Money arrives from the database as exact decimal strings ("1234.5000"). It is only ever formatted
// here, never turned into a floating-point number.

/** "1234.5" -> "$1,234.50"; "-10" -> "-$10.00". Rounds half-up to `decimals` places on the string. */
export function money(value: string | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || value === "") return "";
  const fixed = roundDecimalString(String(value), decimals);
  const negative = fixed.startsWith("-");
  const [whole, frac] = (negative ? fixed.slice(1) : fixed).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}$${grouped}${decimals > 0 ? "." + frac : ""}`;
}

/** Percent from a decimal string: "20.0000" -> "20%", "12.5000" -> "12.5%". */
export function pct(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  let s = String(value);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return `${s}%`;
}

/** Exact half-up rounding of a decimal string. */
export function roundDecimalString(value: string, decimals: number): string {
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(value.trim());
  if (!m) return value;
  const sign = m[1];
  const whole = m[2] || "0";
  const frac = m[3] || "";
  const digits = (whole + frac.padEnd(decimals + 1, "0").slice(0, decimals + 1)).replace(/^0+(?=\d)/, "");
  let n = BigInt(digits.slice(0, -1) || "0");
  if (Number(digits.slice(-1)) >= 5) n += BigInt(1);
  let s = n.toString().padStart(decimals + 1, "0");
  s = decimals > 0 ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
  const isZero = /^0*\.?0*$/.test(s);
  return (sign && !isZero ? "-" : "") + s;
}

/** A typed discount: a plain decimal from 0 up to, not including, 100. */
export function parseDiscount(input: FormDataEntryValue | null): string | null {
  const s = parseAmount(typeof input === "string" ? input.replace("%", "") : input);
  return s !== null && Number(s) >= 0 && Number(s) < 100 ? s : null;
}

/** Validates a typed amount ("1,234.50" -> "1234.50"); returns null if it is not a plain decimal. */
export function parseAmount(input: FormDataEntryValue | null): string | null {
  if (input === null) return null;
  const s = String(input).replace(/[$,\s]/g, "");
  if (s === "") return null;
  return /^-?\d+(\.\d+)?$/.test(s) ? s : null;
}

/** Adds decimal strings exactly, in cents, without floating point. */
export function sumMoney(xs: string[]): string {
  const cents = xs.reduce((acc, x) => {
    const [w, f = ""] = x.replace("-", "").split(".");
    const c = BigInt(w || "0") * BigInt(100) + BigInt((f + "00").slice(0, 2));
    return acc + (x.startsWith("-") ? -c : c);
  }, BigInt(0));
  const neg = cents < BigInt(0);
  const abs = neg ? -cents : cents;
  return `${neg ? "-" : ""}${abs / BigInt(100)}.${(abs % BigInt(100)).toString().padStart(2, "0")}`;
}
