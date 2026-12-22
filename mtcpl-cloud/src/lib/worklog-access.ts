import type { AppRole, Profile } from "@/lib/types";

/**
 * Who has a work register (mig 248).
 *
 * Daksh, and Parth Sompura — the carving head, added Dec 2026 on
 * Naresh's ask. Parth is the only person holding that role, so this
 * is him and not a department; if a second carving head is ever
 * appointed they get their own register too, which is the right
 * answer anyway.
 *
 * ONE list on purpose: the page, every server action and the Work
 * Diary pill all read it, so widening it cannot leave one of them
 * behind as the gate somebody forgot. The page used to carry its own
 * hardcoded ["developer"] beside this function — two copies of the
 * same answer, which is how a widening half-lands.
 *
 * Widening it does not make anybody's day readable by anybody else.
 * Every query filters on owner_id and the table carries RLS with no
 * policies, so a second role here means a second register, not a
 * shared one. Naresh cannot read Parth's hours here, and Parth
 * cannot read Daksh's — if somebody wants the manager's view, that
 * is a different screen and a deliberate one.
 */
export const WORKLOG_ROLES: AppRole[] = ["developer", "carving_head"];

export function canUseWorkLog(p: Pick<Profile, "role">): boolean {
  return (WORKLOG_ROLES as readonly string[]).includes(p.role);
}
