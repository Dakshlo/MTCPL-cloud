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
] as const;

export type BlockType = (typeof BLOCK_TYPES)[number];

export type Block = {
  id: string;
  type: BlockType;
  /** PLAIN TEXT. Never HTML — see the migration's note on why. */
  text: string;
  /** todo only. */
  checked?: boolean;
};

export type NoteRow = {
  id: string;
  parent_id: string | null;
  title: string;
  icon: string | null;
  position: number;
  updated_at: string;
  /** The day this page is for, if it has one. See "Reminders" below. */
  due_at: string | null;
};

/** A note with its body — only ever the one being edited. */
export type NoteFull = NoteRow & { body: Block[] };

export const UNTITLED = "Untitled";

/** A new empty block. Ids are only needed to key React rows and to
 *  track the caret, so they never leave the browser session. */
export function newBlock(type: BlockType = "p", text = ""): Block {
  return { id: Math.random().toString(36).slice(2, 10), type, text };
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
      ...(type === "todo" ? { checked: r.checked === true } : {}),
    });
  }
  // Never hand back an empty document: the editor needs a line to put
  // the caret on, and an empty page with nothing to click reads broken.
  return out.length ? out : [newBlock()];
}

/** The first line with words in it — used for the tree's preview and
 *  for naming a note the person never titled. */
export function firstLine(blocks: Block[]): string {
  for (const b of blocks) {
    const t = b.text.trim();
    if (t) return t;
  }
  return "";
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

export const NOTE_FONTS = ["sans", "serif", "mono"] as const;
export const NOTE_SIZES = ["s", "m", "l"] as const;

export type NoteFont = (typeof NOTE_FONTS)[number];
export type NoteSize = (typeof NOTE_SIZES)[number];

export type NotePrefs = {
  font: NoteFont;
  size: NoteSize;
  /** Full width — let the writing run the whole way across. */
  wide: boolean;
};

export const DEFAULT_PREFS: NotePrefs = { font: "sans", size: "m", wide: false };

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
  return { font, size, wide: o.wide === true };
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

/** "2026-12-25" → the instant that day begins in India, as ISO UTC. */
export function dayToInstant(ymd: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  const utcMidnight = Date.UTC(Number(y), Number(mo) - 1, Number(d));
  const t = utcMidnight - IST_OFFSET_MIN * 60_000;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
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

/** Past its day — the chip turns red and the wording changes. */
export function isOverdue(iso: string | null | undefined): boolean {
  const day = instantToDay(iso);
  return !!day && day < todayInIndia();
}
