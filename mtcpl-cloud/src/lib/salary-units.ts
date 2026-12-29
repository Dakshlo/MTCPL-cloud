/**
 * The order units are listed in: Unit 1, 2, 3, 4.
 *
 * A plain module, so the server loaders, the exports and the client
 * views all sort by the one rule.
 *
 * Unit 1 is stored as "MTCPL-1" and the others as "MTCPL UNIT-2",
 * "MTCPL UNIT-3"…, so A–Z put Unit 1 last. The number at the end of the
 * name is what people mean by the unit, so that is what decides. A site
 * with no number comes after the numbered ones, and "nothing set" last.
 */

/** 1 for "MTCPL-1", 2 for "MTCPL UNIT-2", null for "Rohtak site". */
export function unitNumber(name: string | null | undefined): number | null {
  const m = (name ?? "").trim().match(/(\d+)$/);
  return m ? Number(m[1]) : null;
}

/** "" and the "(No organization)" label both mean nothing was set. */
const isBlank = (s: string) => !s || /^\(no /i.test(s);

export function compareUnits(a: string | null | undefined, b: string | null | undefined): number {
  const x = (a ?? "").trim(), y = (b ?? "").trim();
  if (isBlank(x) !== isBlank(y)) return isBlank(x) ? 1 : -1;
  const n = unitNumber(x), m = unitNumber(y);
  if (n !== null && m !== null && n !== m) return n - m;
  if ((n === null) !== (m === null)) return n === null ? 1 : -1;
  return x.localeCompare(y);
}
