/**
 * The place tree.
 *
 * Naresh asked to walk into the land the way he walks into a notebook:
 * open Rajasthan, and Pindwara and Ajari are inside it; open Pindwara
 * and every Pindwara plot is there.
 *
 * That hierarchy is already written on every record — state, district,
 * tehsil, village, in that order — so the tree is DERIVED from the rows
 * and there is nothing to maintain. Add a plot in a new village and the
 * village appears; archive the last one and it goes. No folder table, no
 * second place for the truth to live.
 *
 * A level left blank does not swallow the row: it becomes "Not set" at
 * that level, so a half-filled record is visible and obviously
 * half-filled rather than missing.
 *
 * Folders are grouped on the name LOWERCASED and trimmed, and wear the
 * most recently entered spelling — rows arrive newest first, so a
 * correction typed today becomes the folder's name. Nobody types a register in one
 * consistent case — the first real row went in as "ajari / pindwara /
 * sirohi" — and "Ajari" sitting next to "ajari" as two folders holding
 * half the plots each is the way a tree like this quietly stops being
 * worth opening.
 */

import type { Land } from "./_types";

/** Deepest first is how people read an address out loud; we store it
 *  broadest first, because that is how you walk into it. */
export const PLACE_LEVELS = ["state", "district", "tehsil", "village"] as const;
export type PlaceLevel = (typeof PLACE_LEVELS)[number];

export const UNSET = "Not set";

export type PlaceNode = {
  /** The full path, joined with "\u0000" so a real name containing a
   *  slash cannot forge a different node. */
  key: string;
  label: string;
  /** 0 = state … 3 = village. */
  depth: number;
  /** Everything beneath it, not just its direct children. */
  count: number;
  children: PlaceNode[];
};

const SEP = "\u0000";

/** A row's place path as TYPED, broadest first, blanks filled in. */
export function pathOf(l: Land): string[] {
  return PLACE_LEVELS.map((lv) => {
    const v = (l[lv] ?? "").trim();
    return v || UNSET;
  });
}

/** The same path, as the tree groups on it. */
export function normPath(l: Land): string[] {
  return pathOf(l).map((p) => p.toLowerCase());
}

export function keyOf(parts: string[]): string {
  return parts.join(SEP);
}

/** Is this row inside that node? A node of depth d matches every row
 *  whose first d+1 steps are its own. */
export function isUnder(l: Land, nodeKey: string | null): boolean {
  if (!nodeKey) return true;
  const want = nodeKey.split(SEP);
  const got = normPath(l);
  return want.every((w, i) => got[i] === w);
}

/**
 * The node's path back to the top, for a breadcrumb.
 *
 * Read off the tree, not off the key: the key is lowercased for
 * grouping, and a breadcrumb reading "sirohi › pindwara" when the
 * register says "Sirohi" would be the tree correcting the user's
 * spelling in public.
 */
export function crumbsOf(
  tree: PlaceNode[],
  nodeKey: string,
): Array<{ key: string; label: string }> {
  const parts = nodeKey.split(SEP);
  const out: Array<{ key: string; label: string }> = [];
  let level = tree;
  for (let i = 0; i < parts.length; i++) {
    const key = keyOf(parts.slice(0, i + 1));
    const node = level.find((n) => n.key === key);
    if (!node) break;
    out.push({ key, label: node.label });
    level = node.children;
  }
  return out;
}

type Build = {
  key: string;
  label: string;
  depth: number;
  count: number;
  kids: Map<string, Build>;
};

/**
 * Build the whole tree in one pass over the rows.
 *
 * A level that is "Not set" ALL the way down — a record with no place
 * on it at all — would otherwise bury the row under four "Not set"
 * folders. It gets one node at the top instead.
 */
export function buildPlaceTree(land: Land[]): PlaceNode[] {
  const roots = new Map<string, Build>();

  for (const l of land) {
    const shown = pathOf(l);
    const parts = normPath(l);
    // Nothing filled in at all: one honest folder, not a four-deep
    // chain of the same word.
    const depthLimit = parts.every((p) => p === UNSET) ? 1 : parts.length;

    let level = roots;
    for (let i = 0; i < depthLimit; i++) {
      const key = keyOf(parts.slice(0, i + 1));
      let node = level.get(key);
      if (!node) {
        // Newest spelling wins the label; older ones join its folder.
        node = { key, label: shown[i], depth: i, count: 0, kids: new Map() };
        level.set(key, node);
      }
      node.count++;
      level = node.kids;
    }
  }

  const sortOut = (m: Map<string, Build>): PlaceNode[] =>
    [...m.values()]
      .sort((a, b) =>
        // "Not set" always last; otherwise by name, so the tree reads
        // the same every time somebody opens it.
        a.label === UNSET ? 1 : b.label === UNSET ? -1 : a.label.localeCompare(b.label),
      )
      .map((n) => ({
        key: n.key,
        label: n.label,
        depth: n.depth,
        count: n.count,
        children: sortOut(n.kids),
      }));

  return sortOut(roots);
}

/** Every ancestor key of a node, so opening a deep one opens its
 *  parents with it. */
export function ancestorsOf(nodeKey: string): string[] {
  const parts = nodeKey.split(SEP);
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(keyOf(parts.slice(0, i)));
  return out;
}
