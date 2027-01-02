// Shared types of the Cash Employees pages (mig 260). A plain module, so the
// server loaders and the client views can both import it.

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
  /** Days worked, or days absent for a fixed salary. */
  days: number | null;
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

/** Who somebody is. No bank details: these pages do not need them. */
export type CashWho = {
  id: string; name: string; fatherName: string | null; phone: string | null; organization: string | null; designation: string | null;
  salaryType: "fixed" | "variable";
  /** Per month, or per day. */
  rate: number;
  isActive: boolean;
  /** Not in the Employees department at all. */
  cashOnly: boolean;
};

/** A line of the list, for the month being looked at. */
export type CashPerson = CashWho & { rowId: string | null; advanceDue: number; now: CashMonth };

/** What the Pay box shows, read fresh when it opens. */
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
