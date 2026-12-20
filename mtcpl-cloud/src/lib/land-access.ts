import type { AppRole } from "@/lib/types";

/**
 * Land department access (mig 247, Dec 2026).
 *
 * Daksh: "only owner and accountant plus will use it" — so owner,
 * ACCOUNTANT★ (the final-audit role), and developer.
 *
 * The plain ACCOUNTANT is deliberately NOT included. That is the
 * opposite of Vehicles, where the plain accountant is in and
 * accountant★ is out, and it was asked for that way: the person who
 * renews a PUC is not the person who knows which guarantee a registry
 * is sitting behind.
 *
 * One list, imported by every gate — the page, the detail page and
 * each server action. Written out role-by-role in eight places is the
 * shape that drifts: add a role, miss one gate, and you get a hole.
 * Same reasoning as vehicles-access.ts.
 *
 * NOTE: `developer` is a superuser inside requireAuth() and passes
 * regardless, but it stays listed so this array also reads as "who may
 * use Land".
 */
export const LAND_ROLES: AppRole[] = ["owner", "developer", "accountant_star"];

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
