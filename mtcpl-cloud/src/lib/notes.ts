/**
 * The notebook's shared shapes (mig 242).
 *
 * A plain module with no "use client" and no server imports, so the
 * page, the actions and the editor can all import from it. Putting a
 * runtime value in a client module and importing it from a server
 * component gives you a client-reference proxy that throws at request
 * time and that tsc will not catch — this codebase has been bitten.
 */

/** The block types a person actually uses. Anything richer belongs in
 *  a word processor, not in a notebook on a shop-floor dashboard. */
export const BLOCK_TYPES = [
  "p", "h1", "h2", "h3", "bullet", "number", "todo", "quote", "divider",
  "remind",
] as const;

export type BlockType = (typeof BLOCK_TYPES)[number];

export type Block = {
  id: string;
  type: BlockType;
  /** PLAIN TEXT. Never HTML — see the migration's note on why. */
  text: string;
  /** Done. Any list line: number, bullet or to-do. */
  checked?: boolean;
  /** When it was marked done, ISO UTC. Lines ticked before Dec 2026
   *  have no date, and say nothing rather than guess one. */
  doneAt?: string;
  /**
   * number only: the day the point was written, "2026-12-30", in
   * India. His father, Dec 2026: "2. 30/12/26 then whatever the task
   * is", without having to type it.
   *
   * A field and not words in the text, so it cannot be half deleted,
   * it travels with the point, and a reminder does not read it out.
   * Points from before this have none, and show none: the day is not
   * known, and a guess would look exactly like a fact.
   */
  madeOn?: string;
  /** The id of the point it sat under before Done took it to the top,
   *  "" if it was first. How "Not done" puts it back. */
  backTo?: string;
  /**
   * remind only — when this line should ping, as ISO UTC.
   *
   * What the person TYPED lives here. Whether it has been sent lives
   * in note_reminders, because the browser rewrites this whole body on
   * every autosave and would wipe a sent-flag kept beside it. See
   * migration 244.
   */
  remindAt?: string | null;
  /** remind only — did they pick a clock time, or only a day? */
  hasTime?: boolean;
  /** remind only — does it come back? See "Repeating" below. */
  repeat?: Repeat;
  /**
   * How far in this line sits. 0 (the default) is the left margin.
   *
   * Daksh, Dec 2026: "when I'm writing something in number tags eg 1
   * then 2 then 3 then 4, my dad wants a sub line inside 3 which may
   * use roman numbers or something."
   *
   * A FLAT number, not a nested structure. A tree of blocks is the
   * correct model and it is also three days of drag-and-drop, range
   * selection and merge rules; a depth per line gives the same thing
   * on screen, survives a jsonb round trip unchanged, and cannot
   * produce an orphan whose parent was deleted. Word processors have
   * done lists this way for thirty years.
   */
  indent?: number;
};

/** As deep as a line may go. Four levels is more than a notebook
 *  needs, and the marker alphabets run out after three anyway. */
export const MAX_INDENT = 3;

/** The depth of a line, pinned to what the renderer can draw. */
export function indentOf(b: Pick<Block, "indent">): number {
  const d = Math.floor(Number(b.indent ?? 0));
  return Number.isFinite(d) ? Math.min(Math.max(d, 0), MAX_INDENT) : 0;
}

/** Lines that may be pushed in. A heading or a divider at depth 2
 *  would be a heading that is not a heading. */
export function canIndent(t: BlockType): boolean {
  return t === "p" || t === "bullet" || t === "number" || t === "todo";
}

/* ── What the marker says at each depth ───────────────────────────
 *
 * 1. then i. then a., the way an agenda or a contract numbers itself,
 * so a sub-line reads as a sub-line without anyone being told.
 * Bullets change shape for the same reason.
 */

/**
 * ○ rather than the ◦ that reads as the "right" sub-bullet: side by
 * side at this size ◦ and ▪ both drew as the same small dot as •, so
 * the shape change was doing nothing and only the indent carried the
 * level. Checked by zooming into a rendered three-level list. The
 * glyphs are sized per depth in notes-styles.
 */
const BULLETS = ["•", "○", "▪", "‣"] as const;

/** Bullet glyph for a depth. */
export function bulletAt(depth: number): string {
  return BULLETS[Math.min(Math.max(depth, 0), BULLETS.length - 1)];
}

const ROMAN: Array<[number, string]> = [
  [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"],
  [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
];

/** 1 → i, 4 → iv, 14 → xiv. Lower case: it is a sub-line, not a king. */
export function roman(n: number): string {
  let left = Math.max(1, Math.floor(n));
  let out = "";
  for (const [v, sym] of ROMAN) {
    while (left >= v) { out += sym; left -= v; }
  }
  return out;
}

/** 1 → a, 26 → z, 27 → aa. */
export function letter(n: number): string {
  let left = Math.max(1, Math.floor(n));
  let out = "";
  while (left > 0) {
    const r = (left - 1) % 26;
    out = String.fromCharCode(97 + r) + out;
    left = Math.floor((left - 1) / 26);
  }
  return out;
}

/** What a numbered line shows, given its place in its own run. */
export function numberLabel(n: number, depth: number): string {
  if (depth <= 0) return `${n}.`;
  if (depth === 1) return `${roman(n)}.`;
  if (depth === 2) return `${letter(n)}.`;
  return `${n})`;
}

/**
 * Which number a line carries.
 *
 * A run restarts at a parent, so the i/ii/iii under item 3 starts at
 * i again under item 4. Walking backwards: lines deeper than this one
 * belong to a sub-run and are skipped, whatever kind they are (a
 * bullet under point 1 must not make the next point 1 again); a line
 * shallower than this one is the parent and ends the run; a line at
 * this depth that is not numbered ends it too, so a paragraph between
 * two lists starts the second at 1.
 *
 * Done lines wear a tick instead of a number and are not counted, so
 * what is left to do always reads 1, 2, 3.
 */
export function numberAt(blocks: Block[], i: number): number {
  const d = depthOf(blocks[i]);
  let n = 1;
  for (let k = i - 1; k >= 0; k--) {
    const b = blocks[k];
    const dk = depthOf(b);
    if (dk > d) continue;
    if (dk < d || b.type !== "number") break;
    if (!isDone(b)) n++;
  }
  return n;
}

/* ── Lists: groups, moving, and Done ──────────────────────────────
 *
 * The body is a flat list with a depth on each line, so "a point and
 * everything under it" is not a thing in the data; it is the line and
 * the deeper lines that follow it. Every rule about moving a point
 * lives here, in plain functions, so the editor cannot carry a line
 * away and leave its sub-points behind under somebody else.
 */

/** The kinds that are a list, and so can be marked done. */
export function isListType(t: BlockType): boolean {
  return t === "bullet" || t === "number" || t === "todo";
}

/** A line's real depth: a kind that cannot carry one is at the margin. */
export function depthOf(b: Block): number {
  return canIndent(b.type) ? indentOf(b) : 0;
}

export function isDone(b: Block): boolean {
  return isListType(b.type) && b.checked === true;
}

function atDepth(b: Block, d: number): Block {
  return { ...b, indent: d > 0 ? d : undefined };
}

/** The line, open again, with nothing left over from being done. */
export function notDone(b: Block): Block {
  return {
    ...b, checked: b.type === "todo" ? false : undefined,
    doneAt: undefined, backTo: undefined,
  };
}

/** Where line i's group ends: the first line after it and its sub-lines. */
export function groupEnd(blocks: Block[], i: number): number {
  const d = depthOf(blocks[i]);
  let k = i + 1;
  while (k < blocks.length && depthOf(blocks[k]) > d) k++;
  return k;
}

/** Same list, same level: what he sees as one run of points. */
function sameRun(b: Block | undefined, type: BlockType, d: number): boolean {
  return !!b && b.type === type && depthOf(b) === d;
}

/** The first point of the run line i is in. */
function runStart(blocks: Block[], i: number): number {
  const d = depthOf(blocks[i]);
  let start = i;
  for (let k = i - 1; k >= 0; k--) {
    if (depthOf(blocks[k]) > d) continue;
    if (!sameRun(blocks[k], blocks[i].type, d)) break;
    start = k;
  }
  return start;
}

/**
 * Mark a point done, or open it again.
 *
 * Done: it goes to the top of its OWN level with its sub-points, and
 * no further. "20000" under "pay salary" goes to the top there; it
 * never leaves "pay salary".
 *
 * Open again: back to where it was. `backTo` remembers the point
 * it sat under, because the commonest reason to press it is that Done
 * was pressed on the wrong line, and a line that came back in a new
 * place would have to be put right by hand. If that point has itself
 * been done since, its own `backTo` is followed; failing all of that
 * it goes just under the done ones.
 */
export function markDone(blocks: Block[], i: number, done: boolean, nowIso: string): Block[] {
  const b = blocks[i];
  if (!b || !isListType(b.type) || isDone(b) === done) return blocks;
  const d = depthOf(b);
  const end = groupEnd(blocks, i);
  const start = runStart(blocks, i);
  const kids = blocks.slice(i + 1, end);
  const rest = [...blocks.slice(0, i), ...blocks.slice(end)];

  if (done) {
    let backTo = "";
    for (let k = start; k < i; k = groupEnd(blocks, k)) {
      if (!isDone(blocks[k])) backTo = blocks[k].id;
    }
    // Points that were between that one and this, and are done and
    // gone to the top already: it sat under the last of THEM, or two
    // neighbours opened again would come back the wrong way round.
    const away = new Map<string, string>();
    for (let k = start; sameRun(blocks[k], b.type, d); k = groupEnd(blocks, k)) {
      const x = blocks[k];
      if (isDone(x) && x.backTo !== undefined) away.set(x.backTo, x.id);
    }
    for (let next = away.get(backTo); next; next = away.get(backTo)) {
      away.delete(backTo);
      backTo = next;
    }
    rest.splice(start, 0, { ...b, checked: true, doneAt: nowIso, backTo }, ...kids);
    return rest;
  }

  // The points left in this run, by id, and the end of the done ones.
  const at = new Map<string, number>();
  let under = start;
  for (let k = start; sameRun(rest[k], b.type, d); k = groupEnd(rest, k)) {
    at.set(rest[k].id, k);
    if (isDone(rest[k])) under = groupEnd(rest, k);
  }
  const seen = new Set<string>();
  for (let id = b.backTo; id && at.has(id) && !seen.has(id);) {
    seen.add(id);
    const k = at.get(id) as number;
    if (!isDone(rest[k])) { under = groupEnd(rest, k); break; }
    id = rest[k].backTo;
  }
  rest.splice(under, 0, notDone(b), ...kids);
  return rest;
}

/**
 * One step to the right: under the point above it.
 *
 * Only where there IS a point above it at its own level, and never
 * under one that is already done, which would file live work inside
 * finished work. Its sub-points come along, so it is also refused when
 * the deepest of them is as deep as a line may go.
 */
export function canMoveIn(blocks: Block[], i: number): boolean {
  const b = blocks[i];
  if (!b || !canIndent(b.type) || isDone(b)) return false;
  const d = depthOf(b);
  for (let k = i; k < groupEnd(blocks, i); k++) {
    if (depthOf(blocks[k]) >= MAX_INDENT) return false;
  }
  for (let k = i - 1; k >= 0; k--) {
    if (depthOf(blocks[k]) > d) continue;
    return canIndent(blocks[k].type) && depthOf(blocks[k]) === d && !isDone(blocks[k]);
  }
  return false;
}

export function moveIn(blocks: Block[], i: number): Block[] {
  if (!canMoveIn(blocks, i)) return blocks;
  const end = groupEnd(blocks, i);
  return blocks.map((b, k) => (k >= i && k < end ? atDepth(b, depthOf(b) + 1) : b));
}

/**
 * One step back to the left: out from under its parent.
 *
 * It lands after everything else its parent holds. Left where it was,
 * the points below it would silently become ITS sub-points, and a man
 * who moved one line would have moved three.
 */
export function canMoveOut(blocks: Block[], i: number): boolean {
  const b = blocks[i];
  return !!b && !isDone(b) && depthOf(b) > 0;
}

export function moveOut(blocks: Block[], i: number): Block[] {
  if (!canMoveOut(blocks, i)) return blocks;
  const d = depthOf(blocks[i]);
  const end = groupEnd(blocks, i);
  let at = end;
  while (at < blocks.length && depthOf(blocks[at]) >= d) at++;
  // Out of a done point: below the done ones, not in among them.
  while (at < blocks.length && depthOf(blocks[at]) === d - 1 && isDone(blocks[at])) {
    at = groupEnd(blocks, at);
  }
  return [
    ...blocks.slice(0, i),
    ...blocks.slice(end, at),
    ...blocks.slice(i, end).map((b) => atDepth(b, depthOf(b) - 1)),
    ...blocks.slice(at),
  ];
}

/** Where Enter puts the next point: past this one's sub-points, and
 *  past the done ones when this one is done. */
export function nextPointAt(blocks: Block[], i: number): number {
  const b = blocks[i];
  let at = groupEnd(blocks, i);
  if (isDone(b)) {
    while (sameRun(blocks[at], b.type, depthOf(b)) && isDone(blocks[at])) at = groupEnd(blocks, at);
  }
  return at;
}

/* ── The day a point was written ──────────────────────────────── */

/** "2026-12-30", and a day that exists. */
export function isDay(s: unknown): s is string {
  if (typeof s !== "string" || !/^2\d{3}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** "2026-12-30" → "30/12/26", the way he writes a date. */
export function dmy(day: string): string {
  return isDay(day) ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(2, 4)}` : "";
}

/**
 * A numbered point gets its date with its first words, not when the
 * number appears: a blank "7." left open at night and written in the
 * next morning belongs to the morning.
 */
export function stamped(b: Block, today = todayInIndia()): Block {
  return b.type === "number" && b.text.trim() && !b.madeOn ? { ...b, madeOn: today } : b;
}

/** The date, read from something we did not write. Like readDone, this
 *  has to be used on the way in AND on the way out. */
export function readMade(type: BlockType, r: Record<string, unknown>): Partial<Block> {
  return type === "number" && isDay(r.madeOn) ? { madeOn: r.madeOn } : {};
}

export type LineState = {
  /** Done itself, or sitting under a point that is. */
  finished: boolean;
  /** Points directly under it, and how many of those are done. */
  kids: number;
  kidsDone: number;
};

/** What every line needs to know about the lines around it. */
export function lineStates(blocks: Block[]): LineState[] {
  const out: LineState[] = [];
  // The open chain of parents, outermost first.
  const up: number[] = [];
  blocks.forEach((b, i) => {
    const d = depthOf(b);
    while (up.length && depthOf(blocks[up[up.length - 1]]) >= d) up.pop();
    const parent = up.length ? up[up.length - 1] : -1;
    out.push({
      finished: isDone(b) || (parent >= 0 && out[parent].finished),
      kids: 0, kidsDone: 0,
    });
    if (parent >= 0 && isListType(b.type) && b.text.trim()) {
      out[parent].kids++;
      if (isDone(b)) out[parent].kidsDone++;
    }
    up.push(i);
  });
  return out;
}

/** "3 of 8 done", for the whole page. */
export function progressOf(blocks: Block[], states = lineStates(blocks)): { all: number; done: number } {
  let all = 0;
  let done = 0;
  blocks.forEach((b, i) => {
    if (!isListType(b.type) || !b.text.trim()) return;
    all++;
    if (states[i].finished) done++;
  });
  return { all, done };
}

/**
 * The done fields, read from something we did not write.
 *
 * Used on the way in AND on the way out: parseBlocks once knew fewer
 * fields than the editor wrote, and the first autosave after opening a
 * page wiped the ones it had dropped.
 */
export function readDone(type: BlockType, r: Record<string, unknown>): Partial<Block> {
  if (!isListType(type)) return {};
  if (r.checked !== true) return type === "todo" ? { checked: false } : {};
  const at = typeof r.doneAt === "string" ? Date.parse(r.doneAt) : NaN;
  return {
    checked: true,
    ...(Number.isFinite(at) ? { doneAt: new Date(at).toISOString() } : {}),
    ...(typeof r.backTo === "string" ? { backTo: r.backTo.slice(0, 40) } : {}),
  };
}

export type NoteRow = {
  id: string;
  parent_id: string | null;
  title: string;
  icon: string | null;
  position: number;
  updated_at: string;
  /** The day this page is for, if it has one. See "Reminders" below. */
  due_at: string | null;
  /** Did they pick a clock time for it, or only a day? */
  due_has_time: boolean;
  /** 'none', or how often it comes back. */
  due_repeat: Repeat;
};

/** A note with its body — only ever the one being edited. */
export type NoteFull = NoteRow & { body: Block[] };

export const UNTITLED = "Untitled";

/**
 * Shortest password the notepad lock will take (migs 246, 249).
 *
 * Lives here, not in lib/notes-lock, only because the dialog has to
 * word itself and notes-lock is server-only. Short on purpose: he is
 * 60 and this is his own notebook on his own laptop, not a bank, and
 * a rule demanding a symbol and a capital is how you get the password
 * written on the desk beside it.
 */
export const MIN_LOCK_LENGTH = 4;

/** A new empty block. Ids are only needed to key React rows and to
 *  track the caret, so they never leave the browser session. */
export function newBlock(type: BlockType = "p", text = "", indent = 0): Block {
  return {
    id: Math.random().toString(36).slice(2, 10), type, text,
    ...(indent > 0 ? { indent } : {}),
  };
}

/**
 * Coerce whatever came out of jsonb into blocks we can render.
 *
 * The body column is checked to be an array and nothing else, so this
 * is the only thing standing between a hand-edited row and a crash in
 * the editor. It drops what it cannot read rather than throwing: a
 * person whose notebook will not open has lost the notebook.
 */
export function parseBlocks(raw: unknown): Block[] {
  if (!Array.isArray(raw)) return [newBlock()];
  const out: Block[] = [];
  for (const b of raw) {
    if (!b || typeof b !== "object") continue;
    const r = b as Record<string, unknown>;
    const type = BLOCK_TYPES.includes(r.type as BlockType) ? (r.type as BlockType) : "p";
    out.push({
      id: typeof r.id === "string" && r.id ? r.id : Math.random().toString(36).slice(2, 10),
      type,
      text: typeof r.text === "string" ? r.text : "",
      ...(canIndent(type) && indentOf(r as Pick<Block, "indent">) > 0
        ? { indent: indentOf(r as Pick<Block, "indent">) }
        : {}),
      ...readDone(type, r),
      ...readMade(type, r),
      /**
       * A reminder line's clock has to come back too.
       *
       * This function predates the reminder block and carried only
       * the tick on a to-do, so every read from the database handed
       * the editor a reminder with no date on it — and the first
       * autosave after that wrote the empty one back over the real
       * one. The date survived until the moment he left the page and
       * returned, which is exactly how it was reported: set it, come
       * back, and the line says "set a time" again.
       */
      ...(type === "remind"
        ? {
            remindAt:
              typeof r.remindAt === "string" && Number.isFinite(Date.parse(r.remindAt))
                ? r.remindAt
                : null,
            hasTime: r.hasTime === true,
            repeat: parseRepeat(r.repeat),
          }
        : {}),
    });
  }
  // Never hand back an empty document: the editor needs a line to put
  // the caret on, and an empty page with nothing to click reads broken.
  return out.length ? out : [newBlock()];
}

/**
 * The first line with words in it that is still to do: what a page's
 * reminder quotes on WhatsApp.
 *
 * Done lines sit at the top of their list, so "the first line" on its
 * own would remind him about the one thing he has finished. If all of
 * it is done, the first line is still better than nothing.
 */
export function firstLine(blocks: Block[]): string {
  const states = lineStates(blocks);
  const open = blocks.find((b, i) => b.text.trim() && !states[i].finished);
  return (open ?? blocks.find((b) => b.text.trim()))?.text.trim() ?? "";
}

/** Depth-first flatten of a parent→children map, for rendering the
 *  tree and for any walk that has to respect order. */
export function childrenOf(notes: NoteRow[], parentId: string | null): NoteRow[] {
  return notes
    .filter((n) => n.parent_id === parentId)
    .sort((a, b) => a.position - b.position || a.updated_at.localeCompare(b.updated_at));
}

/** Every ancestor of a note, outermost first — the breadcrumb. */
export function trailOf(notes: NoteRow[], id: string): NoteRow[] {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const out: NoteRow[] = [];
  let cur = byId.get(id);
  const guard = new Set<string>();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    out.unshift(cur);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return out;
}

/** Ids of a note and everything under it. Used to stop a note being
 *  dragged inside its own child, which would orphan the whole branch. */
export function subtreeIds(notes: NoteRow[], rootId: string): Set<string> {
  const out = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of notes) {
      if (n.parent_id && out.has(n.parent_id) && !out.has(n.id)) {
        out.add(n.id);
        grew = true;
      }
    }
  }
  return out;
}



/* ── How the page looks ───────────────────────────────────────────
 *
 * Reading comfort, stored per person (profiles.notes_prefs, mig 243).
 * Deliberately three knobs: Notion's own menu is this short, and a
 * notepad nobody has to learn was the whole brief.
 */

export const NOTE_FONTS = ["sans", "serif", "hand", "mono"] as const;
export const NOTE_SIZES = ["s", "m", "l"] as const;

export type NoteFont = (typeof NOTE_FONTS)[number];
export type NoteSize = (typeof NOTE_SIZES)[number];

export type NotePrefs = {
  font: NoteFont;
  size: NoteSize;
  /** Full width — let the writing run the whole way across. */
  wide: boolean;
  /** Fold the done lines away. Off unless asked: he wants to SEE them. */
  hideDone: boolean;
};

export const DEFAULT_PREFS: NotePrefs = { font: "sans", size: "m", wide: false, hideDone: false };

/**
 * Read stored preferences, keeping only values we recognise.
 *
 * The column is free-form jsonb, so a bad key, an old key or a hand
 * edit must not be able to put the page into a state the CSS has no
 * rule for. Anything unrecognised silently falls back to the default
 * rather than throwing: a stale preference should never be the reason
 * somebody cannot reach what they wrote.
 */
export function parsePrefs(raw: unknown): NotePrefs {
  const o = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const font = NOTE_FONTS.includes(o.font as NoteFont) ? (o.font as NoteFont) : DEFAULT_PREFS.font;
  const size = NOTE_SIZES.includes(o.size as NoteSize) ? (o.size as NoteSize) : DEFAULT_PREFS.size;
  return { font, size, wide: o.wide === true, hideDone: o.hideDone === true };
}

/* ── Reminders ────────────────────────────────────────────────────
 *
 * A page can carry a date. On the morning of that date its owner gets
 * a WhatsApp — see lib/wa-note-reminder and /api/notes-reminders/run.
 *
 * The date is a DAY, not a moment. "Parlai pump land" is due on the
 * 4th; it is not due at 14:07. Storing a day as a timestamp needs a
 * zone to be meaningful, and the only zone that matters here is the
 * one the yard works in, so a day is pinned to midnight IST and read
 * back the same way. Pin it to UTC midnight instead and a date set in
 * the evening comes back as the day before.
 */

/** Indian Standard Time, which has no daylight saving to chase. */
const IST_OFFSET_MIN = 5 * 60 + 30;

/**
 * The hour a day-only reminder goes out.
 *
 * Someone who writes a date and no time means "that day", and a thing
 * you are told at midnight you are not told at all. Eight in the
 * morning is when the yard starts.
 */
export const DEFAULT_REMIND_HOUR_IST = 8;

/**
 * "2026-12-25" plus an optional "15:30" → the instant in India, UTC.
 *
 * With no time it lands at eight that morning rather than midnight.
 */
export function dayToInstant(ymd: string, hhmm?: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const [, y, mo, d] = m;

  let hh = DEFAULT_REMIND_HOUR_IST;
  let mi = 0;
  if (hhmm) {
    // Seconds tolerated: some browsers hand back "14:30:00" from a
    // time field, and refusing that silently dropped the whole date.
    const t = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(hhmm.trim());
    if (!t) return null;
    hh = Number(t[1]);
    mi = Number(t[2]);
    if (hh > 23 || mi > 59) return null;
  }

  const utcWall = Date.UTC(Number(y), Number(mo) - 1, Number(d), hh, mi);
  const t = utcWall - IST_OFFSET_MIN * 60_000;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** The reverse, for putting a stored instant back in a time field. */
export function instantToTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t + IST_OFFSET_MIN * 60_000).toISOString().slice(11, 16);
}

/** "15:30" → "3:30 pm", which is how people here read a clock. */
export function clockLabel(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return "";
  const h = Number(m[1]);
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

/** The reverse, for putting the stored value back in a date field. */
export function instantToDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const shifted = new Date(t + IST_OFFSET_MIN * 60_000);
  return shifted.toISOString().slice(0, 10);
}

/** Today in India, as a date-field value. */
export function todayInIndia(): string {
  return new Date(Date.now() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/**
 * How a reminder reads on a chip: "Today", "Tomorrow 3:30 pm", "4 Jul".
 *
 * The time is only shown when one was actually chosen. Printing
 * "8:00 am" on every date he set without a time would be the app
 * telling him something he did not say.
 */
export function whenLabel(iso: string | null | undefined, hasTime?: boolean): string {
  const day = dueLabel(iso);
  if (!day || !hasTime) return day;
  const t = clockLabel(instantToTime(iso));
  return t ? `${day} ${t}` : day;
}

/** How a due date reads on a chip: "Today", "Tomorrow", "4 Jul". */
export function dueLabel(iso: string | null | undefined): string {
  const day = instantToDay(iso);
  if (!day) return "";
  const today = todayInIndia();
  if (day === today) return "Today";
  const diff = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const d = new Date(`${day}T00:00:00Z`);
  const month = d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const base = `${d.getUTCDate()} ${month}`;
  // The year only earns its space once it is not this one.
  return d.getUTCFullYear() === new Date().getUTCFullYear() ? base : `${base} ${d.getUTCFullYear()}`;
}

/**
 * Past its day — the chip turns red.
 *
 * Judged by the DAY, not the instant, even when a time was set: a
 * three o'clock reminder is not "late" at half past three, it is
 * something you were told about this morning. It turns red tomorrow.
 */
export function isOverdue(iso: string | null | undefined): boolean {
  const day = instantToDay(iso);
  return !!day && day < todayInIndia();
}

/** The reminder lines inside a page that are actually set. */
export function reminderBlocks(blocks: Block[]): Block[] {
  return blocks.filter((b) => b.type === "remind" && b.remindAt);
}


/* ── Repeating ─────────────────────────────────────────────────────
 *
 * A reminder can come back. Four rhythms, which is as many as anyone
 * sets by hand: every day, week, month, year. Anything finer belongs
 * in a calendar, not in a notebook.
 *
 * The date the person set never moves. What moves is `remind_at`, the
 * NEXT firing, which the sweep advances after each one. Migration 245
 * explains why those have to be two separate columns.
 */

export const REPEATS = ["none", "daily", "weekly", "monthly", "yearly"] as const;
export type Repeat = (typeof REPEATS)[number];

/** On the buttons. */
export const REPEAT_LABELS: Record<Repeat, string> = {
  none: "Once",
  daily: "Every day",
  weekly: "Every week",
  monthly: "Every month",
  yearly: "Every year",
};

/** On the chip, where there is less room. */
export const REPEAT_SHORT: Record<Repeat, string> = {
  none: "",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

export function parseRepeat(v: unknown): Repeat {
  return REPEATS.includes(v as Repeat) ? (v as Repeat) : "none";
}

/**
 * When does this fire next, after `after`?
 *
 * Steps in Indian wall-clock time, not in milliseconds: "every month"
 * means the 5th again, not 30 days later, and a day is a day whatever
 * its length. India has no daylight saving, so the shift is constant
 * — but the day/month arithmetic still has to happen on calendar
 * fields, or a monthly reminder walks backwards through the year.
 *
 * It steps until it is genuinely in the future, so a daily reminder
 * that missed a week of sweeps comes back on today's date rather than
 * firing seven times to catch up. The cap stops a bad row spinning.
 */
export function nextOccurrence(
  iso: string,
  repeat: Repeat,
  after: Date = new Date(),
): string | null {
  if (repeat === "none") return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;

  // Work on a Date whose UTC fields read as India's wall clock.
  const wall = new Date(t + IST_OFFSET_MIN * 60_000);
  // The day of the month he actually chose. Kept so that a monthly
  // reminder on the 31st does not become "the 28th" for good the
  // first time it passes through February.
  const anchorDay = wall.getUTCDate();
  const cutoff = after.getTime();

  for (let i = 0; i < 500; i++) {
    switch (repeat) {
      case "daily":
        wall.setUTCDate(wall.getUTCDate() + 1);
        break;
      case "weekly":
        wall.setUTCDate(wall.getUTCDate() + 7);
        break;
      case "monthly":
      case "yearly": {
        const step = repeat === "monthly" ? 1 : 12;
        const y = wall.getUTCFullYear();
        const m = wall.getUTCMonth() + step;
        // Last day of the target month, so the 31st lands on the 30th
        // or the 28th rather than spilling into the month after.
        const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
        wall.setUTCFullYear(y, m, Math.min(anchorDay, lastDay));
        break;
      }
    }
    const utc = wall.getTime() - IST_OFFSET_MIN * 60_000;
    if (utc > cutoff) return new Date(utc).toISOString();
  }
  return null;
}

/**
 * What the chip says.
 *
 * A repeating reminder reads by its rhythm — "Daily 3:30 pm" — not by
 * its next date. "Tomorrow" on something set to every day is true and
 * useless; the rhythm is the thing he wants to see at a glance. The
 * next date goes in the hover.
 */
export function chipLabel(
  iso: string | null | undefined,
  hasTime?: boolean,
  repeat: Repeat = "none",
): string {
  if (repeat === "none") return whenLabel(iso, hasTime);
  const t = hasTime ? clockLabel(instantToTime(iso)) : "";
  return t ? `${REPEAT_SHORT[repeat]} ${t}` : REPEAT_SHORT[repeat];
}
