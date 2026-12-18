import type { Profile } from "@/lib/types";

/**
 * Who can open the notebook (migs 242, 243).
 *
 * Owners and the developer. It was developer-only while it was being
 * tried out; Dec 2026 it was handed to the owners — Naresh, Nikhil
 * and Vinay — which is who it was asked for in the first place.
 *
 * This is ONE function on purpose. The page, every server action and
 * the Work Diary pill all ask this same question, so widening it
 * cannot leave one of them behind as the gate somebody forgot.
 *
 * Privacy does not come from this gate, and that is the point worth
 * holding on to as it widens. Opening the notebook shows you YOUR
 * notes and nobody else's — every query filters on owner_id, and the
 * table has RLS on with no policies so nothing reaches it except
 * through those queries. Three owners here means three separate
 * notebooks, not one they share: Naresh cannot read Nikhil's, and
 * adding a fourth role would not change that either.
 */
export function canUseNotes(p: Pick<Profile, "role">): boolean {
  return p.role === "developer" || p.role === "owner";
}
