import type { AppRole, Profile } from "@/lib/types";

/**
 * The gate register (mig 250).
 *
 * Two different jobs, two different doors:
 *
 *   canUseGate     may open /gate and record a crossing
 *   canAuditGate   may export the register and correct a past entry
 *
 * The gate man gets the first and not the second. He writes down what
 * he is looking at; he does not reopen last week. The office gets both.
 *
 * Like the tool store (mig 234) the gate is a per-person FLAG, not a
 * role: `profiles.can_man_gate`. The men on this gate are a watchman,
 * a supervisor and whoever is standing there on a Sunday, which is not
 * a job title, and handing them a role would hand them a department.
 * One UPDATE adds the next person.
 */

type GateProfile = Pick<Profile, "role"> & { can_man_gate?: boolean | null };

/**
 * The office: sees the whole register, exports it, fixes mistakes.
 *
 * Owner and developer only. Not the accountant — the gate sits in
 * Production, which is not a room an accountant has, so a nav entry
 * for them would be a link they could never see. If the office wants
 * the month's Excel in an accountant's hands, widen this AND give
 * /gate a department they can reach; one without the other looks
 * finished and is not.
 */
export const GATE_OFFICE_ROLES: AppRole[] = ["developer", "owner"];

/**
 * May this person open the gate register at all?
 *
 * Three ways in, and no fourth:
 *   · gate_keeper        it is his whole job (mig 251)
 *   · can_man_gate       somebody else who covers the gate
 *   · owner / developer  the office
 */
export function canUseGate(p: GateProfile): boolean {
  if (p.role === "gate_keeper") return true;
  if (p.can_man_gate === true) return true;
  return GATE_OFFICE_ROLES.includes(p.role as AppRole);
}

/** May this person export the register and edit a past crossing? */
export function canAuditGate(p: GateProfile): boolean {
  return GATE_OFFICE_ROLES.includes(p.role as AppRole);
}
