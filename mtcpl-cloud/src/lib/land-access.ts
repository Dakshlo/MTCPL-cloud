import type { AppRole } from "@/lib/types";

/**
 * Land department access (mig 247, Dec 2026).
 *
 * Owner and developer, and nobody else. It was built for owner +
 * ACCOUNTANT★ on the first pass; Daksh narrowed it the same week —
 * "keep land for only dev and owner naresh, from all other drop that".
 *
 * So this is Naresh's and Daksh's. Land papers are not accounts: a
 * registry sitting behind a bank guarantee is not something the
 * final-audit role needs to read to do its job, and the smaller the
 * list the less there is to get wrong.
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
export const LAND_ROLES: AppRole[] = ["owner", "developer"];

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

/** Units people here actually say. Bigha first — it is what the
 *  Haryana / Rajasthan papers are written in. */
export const AREA_UNITS = ["bigha", "acre", "hectare", "sq yard", "sq ft"] as const;
export type AreaUnit = (typeof AREA_UNITS)[number];

export const DOC_TYPES = [
  "Registry",
  "Patta",
  "Mutation",
  "Map",
  "Tax receipt",
  "Other",
] as const;
