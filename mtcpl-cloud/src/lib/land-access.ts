import type { AppRole } from "@/lib/types";

/**
 * Land access (mig 247, Dec 2026).
 *
 * Owner, developer and BOTH accountants — the plain one and
 * ACCOUNTANT★. It went out owner + ACCOUNTANT★, was narrowed the same
 * week to owner + dev ("keep land for only dev and owner naresh"),
 * and was widened again in Dec 2026: "open that for both accountants".
 *
 * Nobody else. A land register is a small thing to read and a bad
 * thing to leave lying open.
 *
 * NOT a department any more. It had a tile on the sidebar for a week;
 * Naresh asked for it off — the papers are looked at a few times a
 * year and a permanent tile next to Production and Finance said
 * otherwise. It is a line at the foot of Finance's own list now, which
 * is also the one room all four of these roles already stand in.
 *
 * One list, imported by every gate — the board, the detail page and
 * each server action. Written out role-by-role in eight places is the
 * shape that drifts: add a role, miss one gate, and you get a hole.
 * Same reasoning as vehicles-access.ts.
 *
 * NOTE: `developer` is a superuser inside requireAuth() and passes
 * regardless, but it stays listed so this array also reads as "who may
 * use Land".
 */
export const LAND_ROLES: AppRole[] = ["owner", "developer", "accountant", "accountant_star"];

export function canUseLand(
  p: { role: AppRole } | { role: string } | null | undefined,
): boolean {
  if (!p) return false;
  return (LAND_ROLES as readonly string[]).includes(p.role);
}

/** The two places a set of papers can be. */
export type Custody = "hand" | "bank";

export const CUSTODY_LABELS: Record<Custody, string> = {
  hand: "In hand",
  bank: "With bank",
};

export const DOC_TYPES = [
  "Registry",
  "Patta",
  "Mutation",
  "Map",
  "Tax receipt",
  "Other",
] as const;
