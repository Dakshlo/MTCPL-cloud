// Shared types of the Cash Employees pages (mig 260). A plain module, so the
// server loaders and the client views can both import it.

import { daysInSalaryMonth, payFigures } from "@/lib/salary-permissions";

/** One month of one person, as the cash side sees it. */
export type CashMonth = {
  /** "2026-12" */
  month: string;
  /** open: cash can still be paid for it. sent: its salary is on the way to the bank. paid: complete. */
  state: "open" | "sent" | "paid";
  /** Settled here, in cash. Otherwise the office pays the rest by bank. */
  mine: boolean;
  /** False until a daily man's days are entered: what he earned is not known yet. */
  known: boolean;
  /** Days worked. Days present for a fixed salary, where null is the whole month. */
  days: number | null;
  /** The days are kept aside (mig 261): the office has not started the month, or the month is still running. */
  aside: boolean;
  earned: number;
  /** PF, ESI and TDS. */
  cuts: number;
  /** Advance cut from it. */
  advance: number;
  /** Overtime and bonus, less other cuts. */
  other: number;
  /** Paid in cash, and waiting for the owner to approve. */
  cash: number; waiting: number;
  /** What the bank paid, once it has. */
  bank: number;
  /** Still to pay, after what is waiting. Below zero when more was paid than earned. */
  left: number;
};

/**
 * The most days one month can have.
 *
 * A daily man settled in cash is paid by the shift: "count both working hour
 * and OT and divide it with 8, as 1 shift is of 8 hour." So a month of long
 * days is more than 31 of them, and only three in every day is impossible.
 * Where the bank pays, a day stays a day: PF and the office count those.
 */
export const mostDays = (daily: boolean, mine: boolean, ym: string) => daysInSalaryMonth(ym) * (daily && mine ? 3 : 1);
/**
 * A fixed salary's row keeps the days ABSENT, which is what Pay salary in the
 * office asks for. Here the days PRESENT are asked, of everybody: "even fixed
 * salary, we can add number of days present." One is the month less the other,
 * so this turns either into the other.
 */
export const restOfMonth = (ym: string, days: number | null) => (days == null ? null : Math.round((daysInSalaryMonth(ym) - days) * 100) / 100);
export const tooManyDays = (daily: boolean, mine: boolean, month: string, most: number) =>
  daily && mine ? `${month} can have at most ${most} shifts` : `${month} has ${most} days`;

/** Who somebody is. No bank details: these pages do not need them. */
export type CashWho = {
  id: string; name: string; fatherName: string | null; phone: string | null; organization: string | null; designation: string | null;
  salaryType: "fixed" | "variable";
  /** Per month, or per day. */
  rate: number;
  /** Percent cut on the bank side, 0 for none. */
  pf: number; esi: number; tds: number;
  isActive: boolean;
  /** Not in the Employees department at all. */
  cashOnly: boolean;
};

/** A line of the list, for the month being looked at. */
export type CashPerson = CashWho & {
  rowId: string | null; advanceDue: number;
  /** The most this month may cut of it. */
  advanceOpen: number;
  now: CashMonth;
};

/** What the Pay box shows. It opens with what the page has, and is read again behind that. */
export type PayInfo = {
  who: CashWho;
  /** How many payments to them this screen knows of. One more meanwhile and the payment is refused. */
  seen: number;
  /** Advance still to be cut, and the most this month may cut of it (by month). */
  advanceDue: number; advanceOpen: Record<string, number>;
  /** Newest first. */
  months: CashMonth[];
  /** The month the box starts on. */
  start: string;
};

/** The Pay box of somebody on a list, before the server has answered. */
export const infoOf = (p: CashPerson): PayInfo => ({
  who: p, seen: -1, advanceDue: p.advanceDue, advanceOpen: { [p.now.month]: p.advanceOpen }, months: [p.now], start: p.now.month,
});

/** Nobody is handed paise: a month settled in cash comes to a whole rupee. */
export const inRupees = <F extends { gross: number; net: number }>(mine: boolean, f: F): F => {
  if (!mine) return f;
  const gross = Math.round(f.gross);
  return { ...f, gross, net: Math.round((f.net - f.gross + gross) * 100) / 100 };
};

/** What a month comes to with these days, for showing while they are typed.
 *  The server works it out again, by the same rule, before saving. */
export function figuresFor(who: CashWho, mine: boolean, ym: string, days: number | null): { earned: number; cuts: number } {
  const daily = who.salaryType === "variable";
  const f = inRupees(mine, payFigures(
    {
      monthlySalary: daily ? 0 : who.rate, dailySalary: daily ? who.rate : null, salaryType: who.salaryType,
      pfEnabled: !mine && who.pf > 0, pfPercent: who.pf, esiEnabled: !mine && who.esi > 0, esiPercent: who.esi, tdsEnabled: !mine && who.tds > 0, tdsPercent: who.tds,
    },
    daily ? days : null,
    { absentDays: daily ? null : restOfMonth(ym, days), otAmount: 0, advance: 0, otherDeduction: 0, addition: 0, cashPaid: 0 },
    `${ym}-01`,
  ));
  return { earned: f.gross, cuts: Math.round((f.pfAmount + f.esiAmount + f.tdsAmount) * 100) / 100 };
}
