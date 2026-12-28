// Words for changes made to several ticked rows at once.

export type Failure = { name: string; reason: string };

export type Noun = readonly [one: string, many: string];

export const countOf = (n: number, [one, many]: Noun) => `${n} ${n === 1 ? one : many}`;

/** Names what couldn't be changed, grouped by reason and kept short enough for the message at the top of the page. */
export function failureText(failed: Failure[], noun: Noun): string | null {
  if (!failed.length) return null;
  const byReason = new Map<string, string[]>();
  for (const f of failed) byReason.set(f.reason, [...(byReason.get(f.reason) ?? []), f.name]);
  const groups = [...byReason].slice(0, 3).map(([reason, names]) => {
    const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
    return `${names.slice(0, 3).join(", ")}${more}: ${reason.replace(/\.$/, "")}.`;
  });
  return `${countOf(failed.length, noun)} not changed. ${groups.join(" ")}`;
}
