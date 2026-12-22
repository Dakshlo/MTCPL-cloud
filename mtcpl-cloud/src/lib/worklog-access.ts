import type { Profile } from "@/lib/types";

/**
 * Who has a work register (mig 248).
 *
 * Daksh only, for now — it was asked for as his own, and a register
 * of how somebody spends their hours is not a thing to hand round
 * before its owner has decided it is worth keeping.
 *
 * ONE function on purpose: the page, every server action and the
 * Work Diary pill ask this same question, so widening it cannot
 * leave one of them behind as the gate somebody forgot.
 *
 * Widening it does not make anybody's day readable by anybody else.
 * Every query filters on owner_id and the table carries RLS with no
 * policies, so a second role here means a second register, not a
 * shared one.
 */
export function canUseWorkLog(p: Pick<Profile, "role">): boolean {
  return p.role === "developer";
}
