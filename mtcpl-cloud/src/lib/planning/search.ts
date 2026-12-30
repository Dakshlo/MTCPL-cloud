/**
 * Finding a block or a slab in the 3D Cut Planning lists.
 *
 * Pure, so it can be tested without a browser.
 *
 *   2495              a block or slab number, or part of one
 *   2495, 2501        several at once: a comma means "or"
 *   pinkstone yard 2  words narrow it down: a space means "and"
 *   96x57             a size, in any order, with x, X, × or *
 *   41                a number also finds a side of exactly that length
 */

type Side = number | string | null | undefined;

export type Findable = {
  id: string;
  /** Everything else worth typing: stone, yard, temple, label… */
  words: Array<string | null | undefined>;
  sides: Side[];
};

const clean = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** "yard 2" and "grade a" are one thing each, not a word and a stray letter. */
const joinPairs = (s: string) => s.replace(/\b(yard|grade)\s+([0-9a-z])\b/g, "$1$2");

const SIZE = /^\d+(\.\d+)?([x×*]\d+(\.\d+)?)+$/;

function hasSides(want: number[], sides: Side[]): boolean {
  const left = sides.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  for (const w of want) {
    const at = left.indexOf(w);
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return true;
}

function wordHits(term: string, id: string, text: string, sides: Side[]): boolean {
  if (SIZE.test(term)) return hasSides(term.split(/[x×*]/).map(Number), sides);
  if (id.includes(term) || text.includes(term)) return true;
  return /^\d+(\.\d+)?$/.test(term) && hasSides([Number(term)], sides);
}

/** Does this one match what was typed? Nothing typed matches everything. */
export function matches(query: string, it: Findable): boolean {
  const asks = query.split(",").map(clean).filter(Boolean);
  if (asks.length === 0) return true;
  const id = it.id.toLowerCase();
  const text = joinPairs(clean(it.words.filter(Boolean).join(" ")));
  return asks.some((ask) => {
    // "96 x 57 x 28" typed with spaces is still one size.
    const terms = joinPairs(ask.replace(/(\d)\s*[x×*]\s*(?=\d)/g, "$1x")).split(" ");
    return terms.every((t) => wordHits(t, id, text, it.sides));
  });
}

/**
 * How close the id is, so the block actually typed comes first: 0 is that
 * very number, 1 one of its pieces (2495-1), 2 anything else that matched.
 */
export function closeness(query: string, id: string): 0 | 1 | 2 {
  const low = id.toLowerCase();
  let best: 0 | 1 | 2 = 2;
  for (const ask of query.split(",").map(clean).filter(Boolean)) {
    if (low === ask || low.endsWith(`-${ask}`)) return 0;
    if (low.startsWith(`${ask}-`) || low.includes(`-${ask}-`)) best = 1;
  }
  return best;
}

/** The matching ones, nearest id first, otherwise in the order they came. */
export function search<T>(query: string, list: T[], as: (t: T) => Findable): T[] {
  if (!clean(query.replace(/,/g, " "))) return list;
  return list
    .filter((t) => matches(query, as(t)))
    .map((t, i) => ({ t, i, c: closeness(query, as(t).id) }))
    .sort((a, b) => a.c - b.c || a.i - b.i)
    .map((x) => x.t);
}
