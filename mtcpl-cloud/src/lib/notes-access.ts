import type { Profile } from "@/lib/types";

/**
 * Who can open the notebook (mig 242).
 *
 * Daksh: "for now make for developer only". The notebook is being
 * tried on one person's own notes before his father is handed it, so
 * the gate starts as narrow as a gate gets.
 *
 * This is ONE function on purpose. Letting Naresh in is adding
 * `|| p.role === "owner"` on the line below and nothing else: the page,
 * every server action and the Work Diary pill all ask this same
 * question, so none of them can be the one that was forgotten.
 *
 * Privacy does not come from this gate. Opening the notebook shows you
 * YOUR notes and nobody else's — every query filters on owner_id — so
 * widening the role never widens what anyone can read.
 */
export function canUseNotes(p: Pick<Profile, "role">): boolean {
  return p.role === "developer";
}
