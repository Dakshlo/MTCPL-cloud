// Employees department access (Daksh, Jul 2026).
//
// Salary data is sensitive. Access: owner, developer, BOTH accountants
// (accountant + accountant_star) and the dedicated Employee-register role
// (mig 195). Widen here if Daksh adds roles.

export type SalaryProfile = { role: string };

export const SALARY_ROLES = ["owner", "developer", "accountant", "accountant_star", "employee_register"] as const;

export function canUseSalary(profile: SalaryProfile): boolean {
  return (SALARY_ROLES as readonly string[]).includes(profile.role);
}

/** EPF statutory wage ceiling — PF is 12% of min(salary, this). So above
 *  ₹15,000 salary the PF stays ₹1,800 no matter how high the pay (Daksh). */
export const PF_WAGE_CEILING = 15000;

// ── Rounding rule (Daksh, Jul 2026) — deductions are always WHOLE rupees so the
// wage register / bank file never carry paise:
//   • PF  → normal round-half-up   (560.40 → 560, 560.52 → 561)
//   • ESI → always round UP (ceil)  (560.20 → 561, 560.70 → 561) — the statutory
//           ESI rule rounds the contribution up to the next rupee.
//   • TDS → normal round-half-up    (kept in step with PF so the Total column
//           stays whole; not separately specified).

/** Employee-share PF for a month: pct% of the wage capped at the ceiling,
 *  rounded to the nearest whole rupee. */
export function computePf(base: number, pct: number, enabled: boolean): number {
  if (!enabled) return 0;
  const wage = Math.min(Math.max(0, base), PF_WAGE_CEILING);
  const p = Number.isFinite(pct) ? pct : 12;
  return Math.round((wage * p) / 100);
}

/** Employee-share ESI for a month: pct% (default 0.75 — statutory share) of the
 *  earned gross, no wage ceiling, ALWAYS ROUNDED UP to the next whole rupee.
 *  Mig 193; default corrected in mig 196. */
export function computeEsi(base: number, pct: number, enabled: boolean): number {
  if (!enabled) return 0;
  const wage = Math.max(0, base);
  const p = Number.isFinite(pct) ? pct : 0.75;
  return Math.ceil((wage * p) / 100);
}

/** Employee TDS for a month: pct% (default 10) of the earned gross, no ceiling,
 *  rounded to the nearest whole rupee. Mig 196 — a per-employee flat rate; use
 *  "other deduction" for one-off tax. */
export function computeTds(base: number, pct: number, enabled: boolean): number {
  if (!enabled) return 0;
  const wage = Math.max(0, base);
  const p = Number.isFinite(pct) ? pct : 10;
  return Math.round((wage * p) / 100);
}

// ── Fixed vs by-attendance pay ──────────────────────────────────────
// The salary type is an EXPLICIT per-employee toggle (Daksh, Jul 2026 —
// replaced the short-lived "designation Worker ⇒ by attendance" rule):
//   fixed    → the monthly salary, less any absent days (mig 258);
//   variable → paid BY ATTENDANCE (days present ÷ days in month × salary).
// Any designation can be either.

/** Calendar days in the month of a "YYYY-MM" / "YYYY-MM-01" key (28–31). */
export function daysInSalaryMonth(monthKey: string): number {
  const m = /^(\d{4})-(\d{2})/.exec(monthKey ?? "");
  if (!m) return 30;
  // day 0 of the NEXT month (month here is 1-indexed, passed as JS's 0-indexed
  // next-month) = the last day of THIS month.
  return new Date(Number(m[1]), Number(m[2]), 0).getDate();
}

/**
 * What absent days take off a fixed salary (Daksh, Dec 2026: "they will add
 * 3 days so it will calculate and deduct 3 days' salary").
 *
 * One day is the salary divided by the CALENDAR days of that month, the
 * same length of month the by-days fallback below has always used. In whole
 * rupees, like PF and ESI, so no fixed salary ends in paise.
 */
export function absentCut(monthlySalary: number, absentDays: number | null | undefined, monthKey: string): number {
  const monthly = Math.max(0, Number(monthlySalary) || 0);
  const month = daysInSalaryMonth(monthKey);
  const absent = Math.min(Math.max(0, Number(absentDays) || 0), month);
  return absent === month ? monthly : Math.round((monthly * absent) / month);
}

/** Days for the registers, which print days WORKED for everybody. A fixed
 *  person's row holds the days they were absent instead. */
export function daysPresent(r: { salaryType: "fixed" | "variable"; attendanceDays: number | null; absentDays: number | null }, monthKey: string): number | null {
  if (r.salaryType === "variable" || r.absentDays == null) return r.attendanceDays;
  return Math.max(0, daysInSalaryMonth(monthKey) - r.absentDays);
}

/** A row's EARNED base salary for the month, BEFORE OT / advances / deductions
 *  / PF / ESI:
 *    • fixed        → the monthly salary, less the days they were absent;
 *    • by attendance → dailySalary × days present (mig 194). Falls back to the
 *                      legacy monthlySalary × (attendance ÷ days-in-month),
 *                      capped, when no daily rate is stored, so employees added
 *                      before the daily-wage change keep working.
 *  An UNSET attendance earns 0 (days present must be recorded first).
 *  ONE source of truth for the server (authoritative) and the live UI preview. */
export function earnedSalary(args: {
  monthlySalary: number;
  dailySalary?: number | null;
  salaryType: "fixed" | "variable";
  attendanceDays: number | null;
  /** Fixed salary only. A daily man's absence is already in his days. */
  absentDays: number | null;
  monthKey: string;
}): number {
  if (args.salaryType !== "variable") {
    const monthly = Math.max(0, Number(args.monthlySalary) || 0);
    return Math.round((monthly - absentCut(monthly, args.absentDays, args.monthKey)) * 100) / 100;
  }
  if (args.attendanceDays == null || !Number.isFinite(args.attendanceDays)) return 0;
  const daily = Math.max(0, Number(args.dailySalary) || 0);
  if (daily > 0) return Math.round(daily * Math.max(0, args.attendanceDays) * 100) / 100;
  // Legacy fallback — monthly salary prorated by days-in-month, capped.
  const monthly = Math.max(0, Number(args.monthlySalary) || 0);
  const days = daysInSalaryMonth(args.monthKey);
  const factor = Math.max(0, Math.min(1, args.attendanceDays / days));
  return Math.round(monthly * factor * 100) / 100;
}

/** Everything a month's row works out to, from the person's settings, the
 *  days worked and the month's extras. The server saves these figures and
 *  the screen shows them while typing, so both must come from here. */
export function payFigures(
  e: {
    monthlySalary: number; dailySalary: number | null; salaryType: "fixed" | "variable";
    pfEnabled: boolean; pfPercent: number; esiEnabled: boolean; esiPercent: number; tdsEnabled: boolean; tdsPercent: number;
  },
  attendanceDays: number | null,
  x: {
    absentDays: number | null; otAmount: number; advance: number; otherDeduction: number; addition: number;
    /** Of this month's salary, already handed over in cash (mig 260). It comes off what is left to pay, never off what
     *  was earned: PF, ESI and TDS are on the whole salary. The database does the same sum by itself on every save. */
    cashPaid: number;
  },
  monthKey: string,
): { gross: number; pfAmount: number; esiAmount: number; tdsAmount: number; net: number } {
  const gross = earnedSalary({ monthlySalary: e.monthlySalary, dailySalary: e.dailySalary, salaryType: e.salaryType, attendanceDays, absentDays: x.absentDays, monthKey });
  const pfAmount = computePf(gross, e.pfPercent, e.pfEnabled);
  const esiAmount = computeEsi(gross, e.esiPercent, e.esiEnabled);
  const tdsAmount = computeTds(gross, e.tdsPercent, e.tdsEnabled);
  const net = Math.round((gross - pfAmount - esiAmount - tdsAmount + x.otAmount - x.advance - x.otherDeduction + x.addition - x.cashPaid) * 100) / 100;
  return { gross, pfAmount, esiAmount, tdsAmount, net };
}

// ── Advances (mig 258) ──────────────────────────────────────────────

/**
 * Where a person's advance stands. Worked out every time and never stored:
 * given is what salary_advances says, cut is what their salary rows say. So
 * taking someone out of a batch gives the amount back by itself.
 */
export type AdvanceStanding = {
  /** Everything ever given, cancelled entries left out. */
  given: number;
  /** Already taken back from a PAID salary. */
  cut: number;
  /** Put down to be cut in a month that is not paid yet. */
  planned: number;
};
export const NO_ADVANCE: AdvanceStanding = { given: 0, cut: 0, planned: 0 };
const whole = (n: number) => Math.round(n * 100) / 100;
/** What they still owe today. */
export const advanceDue = (a: AdvanceStanding) => whole(a.given - a.cut);
/** The most one salary row may cut: what is owed, less what OTHER unpaid
 *  months are already going to cut. */
export const advanceOpenTo = (a: AdvanceStanding, rowAdvance: number) => Math.max(0, whole(a.given - a.cut - a.planned + rowAdvance));
