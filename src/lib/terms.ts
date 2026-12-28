// Payment terms as brands print them ("Net 60", "Split Payment Net 30, 60, 90", "2% 10 Net 30", "Prepaid")
// turned into due dates. Dates are "2026-12-28" text throughout, so no time zone can shift a day.

export type Terms = { days: number[]; endOfMonth: boolean };

/** Reads the terms, or null when they can't be read with confidence. */
export function parseTerms(text: string | null | undefined): Terms | null {
  if (!text) return null;
  let t = text.toLowerCase().replace(/\s+/g, " ").trim();
  const endOfMonth = /\be\.?o\.?m\b|end of (the )?month/.test(t);
  // An early-payment discount ("2% 10", "2/10") is not a due date.
  t = t.replace(/\d+(\.\d+)?\s*%\s*(discount\s*)?(if paid\s*)?(within\s*|in\s*|\/\s*)?\d+\s*(days?)?/g, " ");
  t = t.replace(/\b\d(\.\d+)?\s*\/\s*\d+\s*(days?)?\s*,?\s*(?=n(et)?\b|n\/?\d)/g, " ");
  // "3 payments", "2 equal installments" counts them; the days say when.
  t = t.replace(/\b\d+\s*(equal\s*)?(monthly\s*)?(payments?|instal?lments?|parts?)\b/g, " ");
  if (/prox|\bdated?\b/.test(t)) return null;
  const days = (t.match(/\d+/g) ?? []).map(Number);
  if (days.length) {
    const ok = days.every((d, i) => d <= 365 && (i === 0 || d > days[i - 1]));
    const worded = /net|day|\bn\s*\/?\s*\d|split|terms|e\.?o\.?m|end of/.test(t) || /^[\d\s,/&+-]+$/.test(t);
    return ok && worded && days.length <= 12 ? { days, endOfMonth } : null;
  }
  if (endOfMonth) return { days: [0], endOfMonth };
  if (/pre-?paid|receipt|c\.?o\.?d\b|cash|in advance|credit card|immediate/.test(t)) return { days: [0], endOfMonth: false };
  return null;
}

/** The due dates for an invoice of this date. */
export function dueDates(invoiceDate: string | null | undefined, terms: Terms | null): string[] {
  if (!terms || !invoiceDate || !/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) return [];
  const [y, m, d] = invoiceDate.split("-").map(Number);
  return terms.days.map((n) => {
    const base = terms.endOfMonth ? Date.UTC(y, m, 0) : Date.UTC(y, m - 1, d);
    return new Date(base + n * 86_400_000).toISOString().slice(0, 10);
  });
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A printed US date ("04/23/2026", "Apr 23, 2026", "23-APR-26", "2026-04-23") as "2026-04-23", or null. */
export function parseDate(text: string | null | undefined): string | null {
  const s = (text ?? "").trim();
  let y: number, m: number, d: number;
  let r: RegExpExecArray | null;
  if ((r = /^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/.exec(s))) [y, m, d] = [+r[1], +r[2], +r[3]];
  else if ((r = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/.exec(s))) [m, d, y] = [+r[1], +r[2], +r[3]];
  else if ((r = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)/i.exec(s)))
    [m, d, y] = [MONTHS.indexOf(r[1].toLowerCase()) + 1, +r[2], +r[3]];
  else if ((r = /^(\d{1,2})[\s-]([a-z]{3})[a-z]*\.?,?[\s-](\d{4}|\d{2})(?!\d)/i.exec(s)))
    [d, m, y] = [+r[1], MONTHS.indexOf(r[2].toLowerCase()) + 1, +r[3]];
  else return null;
  if (y < 100) y += 2000;
  const at = new Date(Date.UTC(y, m - 1, d));
  if (m < 1 || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return at.toISOString().slice(0, 10);
}
