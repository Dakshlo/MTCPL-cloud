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
