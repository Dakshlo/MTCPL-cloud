/**
 * Which stone did he mean? (mig 253)
 *
 * The man at the gate writes a code by hand and photographs it. What
 * makes that safe to act on is that the answer must be one of the few
 * codes that are OUTSIDE right now, not one of thirty thousand.
 *
 * The rule: book a stone only when exactly one outside code fits what
 * was written. Two that fit, or one that nearly fits, is a question for
 * the office. A wrong stone marked "back" is a stone nobody looks for.
 *
 * Plain module: no server, no browser.
 */

export type OutsideCode = {
  code: string; name: string; remark: string | null;
  challan_id: string; line: number; challan_no: string; party: string; left_at: string | null;
};

/** One line of a slip, as stored on the entry. */
export type SlipLine = {
  read: string;
  state: "back" | "unsure" | "unknown";
  broken: boolean;
  code: string | null;
  challan_id: string | null;
  line: number | null;
  /** Codes it might be, when unsure. */
  options: string[];
};

/** "ROHTAK-0566-19" → prefix ROHTAK, numbers 566 and 19. */
export function parseCode(raw: string): { prefix: string; nums: number[]; digits: string } {
  const s = raw
    .toUpperCase()
    // Devanagari digits, in case.
    .replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    // A 1 or 0 that opens a word is a letter: 1TEM-5001, 0M-0004.
    .replace(/^\s*[1|](?=[A-Z])/, "I").replace(/^\s*0(?=[A-Z])/, "O")
    // A letter O, I or L where the number begins is a digit. Not after a
    // letter: PALI0001 is PALI.
    .replace(/(?<![A-Z])[OQIL|]+(?=\d)/g, (m) => m.replace(/[OQ]/g, "0").replace(/[IL|]/g, "1"));
  const at = s.search(/\d/);
  const head = at < 0 ? s : s.slice(0, at);
  // Nothing after the first digit is ever a letter.
  const tail = at < 0 ? "" : s.slice(at).replace(/[OQ]/g, "0").replace(/[IL|]/g, "1");
  const groups = tail.match(/\d+/g) ?? [];
  return { prefix: head.replace(/[^A-Z]/g, ""), nums: groups.map(Number), digits: groups.join("") };
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

const canon = (p: { nums: number[] }) => p.nums.join("-");
const nearName = (a: string, b: string) => !a || a === b || b.startsWith(a) || distance(a, b) <= 2;

/**
 * @param clear false when the reader itself was not certain of the ink.
 */
export function matchCode(raw: string, clear: boolean, outside: OutsideCode[]): { hit: OutsideCode | null; options: string[] } {
  const w = parseCode(raw);
  if (!w.nums.length) return { hit: null, options: [] };
  const all = outside.map((o) => ({ o, p: parseCode(o.code) }));

  // Same numbers, however the zeros and dashes were written.
  let same = all.filter((x) => canon(x.p) === canon(w));
  if (!same.length && w.digits.length >= 4) same = all.filter((x) => x.p.digits === w.digits);

  const exact = same.filter((x) => x.p.prefix === w.prefix);
  const named = exact.length ? exact : same.filter((x) => nearName(w.prefix, x.p.prefix));

  // One digit away from being a different stone that is also outside.
  const nearby = (name: string) =>
    all.filter((x) => nearName(name, x.p.prefix) && canon(x.p) !== canon(w) && distance(x.p.digits, w.digits) === 1);

  if (named.length === 1) {
    const hit = named[0];
    const twins = clear ? [] : nearby(hit.p.prefix);
    if (!twins.length) return { hit: hit.o, options: [] };
    return { hit: null, options: [hit, ...twins].slice(0, 6).map((x) => x.o.code) };
  }
  const maybe = named.length ? named : same.length ? same : nearby(w.prefix);
  return { hit: null, options: maybe.slice(0, 6).map((x) => x.o.code) };
}

/** A whole slip. The same stone written twice counts once. */
export function matchSlip(
  written: { code: string; broken: boolean; clear: boolean }[],
  outside: OutsideCode[],
): SlipLine[] {
  const out: SlipLine[] = [];
  const seen = new Map<string, SlipLine>();
  for (const x of written) {
    const read = x.code.trim().slice(0, 40);
    if (!read) continue;
    const { hit, options } = matchCode(read, x.clear, outside);
    const key = hit?.code ?? `?${read.toUpperCase()}`;
    const old = seen.get(key);
    if (old) {
      old.broken ||= x.broken;
      continue;
    }
    const line: SlipLine = {
      read, broken: x.broken, options,
      state: hit ? "back" : options.length ? "unsure" : "unknown",
      code: hit?.code ?? null, challan_id: hit?.challan_id ?? null, line: hit?.line ?? null,
    };
    seen.set(key, line);
    out.push(line);
  }
  // A stone already found on this slip cannot also be the doubtful one.
  for (const l of out) {
    if (l.state !== "unsure") continue;
    l.options = l.options.filter((c) => !out.some((x) => x.code === c));
    if (!l.options.length) l.state = "unknown";
  }
  return out;
}
