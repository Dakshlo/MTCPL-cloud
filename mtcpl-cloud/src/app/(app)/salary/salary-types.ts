// Shared types for the Employees department (mig 189 + 193 + 194). Plain module
// so both the server pages / data loaders and the client views can import them.

export type SalaryEmployee = {
  id: string;
  /** Six digits, in no order (mig 259). Never reused: it is printed on their ID card. */
  code: string;
  name: string; organization: string | null; designation: string | null; fatherName: string | null; phone: string | null; aadhaar: string | null;
  bankName: string | null; accountNumber: string | null; ifsc: string | null; beneficiaryName: string | null;
  monthlySalary: number; dailySalary: number | null; salaryType: "fixed" | "variable";
  /** Mig 197 — statutory minimum wage rate (₹/month), reference only, shown on the register. */
  minWageRate: number | null;
  pfEnabled: boolean; uan: string | null; pfPercent: number;
  esiEnabled: boolean; esiNumber: string | null; esiPercent: number;
  tdsEnabled: boolean; tdsPercent: number;
  joinedOn: string | null; isActive: boolean; notes: string | null;
  /** Only for the ID card. */
  bloodGroup: string | null; emergencyPhone: string | null;
};

/** What stops a person going into the bank file. */
export type Missing = "account" | "ifsc" | "salary";
export function missingOf(e: SalaryEmployee): Missing[] {
  const out: Missing[] = [];
  if (!(e.salaryType === "variable" ? e.dailySalary || e.monthlySalary : e.monthlySalary)) out.push("salary");
  if (!e.accountNumber) out.push("account");
  if (!e.ifsc) out.push("ifsc");
  return out;
}

export type SalaryPaymentRow = {
  id: string; employeeId: string; employeeName: string; fatherName: string | null; organization: string | null; designation: string | null; salaryType: "fixed" | "variable"; hasBank: boolean;
  /** To notice one person entered twice, who would otherwise be paid twice. */
  accountNumber: string | null;
  /** Employee salary + PF/ESI settings — for the RowModal's live preview. */
  monthlySalary: number; dailySalary: number | null; pfEnabled: boolean; pfPercent: number; esiEnabled: boolean; esiPercent: number; tdsEnabled: boolean; tdsPercent: number;
  batchId: string | null;
  gross: number; pfAmount: number; esiAmount: number; tdsAmount: number; otAmount: number; otHours: number | null; advance: number; attendanceDays: number | null; remarks: string | null;
  /** Fixed salary only: days cut from it. By-days people have attendanceDays. */
  absentDays: number | null;
  /** The most that can be cut from this pay for the person's advance. */
  advanceOpen: number;
  otherDeduction: number; addition: number; net: number;
  note: string | null; status: "draft" | "paid"; paidAt: string | null;
};

export type SalaryBatch = {
  id: string; label: string; status: "draft" | "paid";
  hdfcGeneratedAt: string | null; paidAt: string | null; createdAt: string;
  /** Mig 259: when the accountant sent it to the owner. Null while it is being filled. */
  sentAt: string | null;
  /** Mig 198: the bank file is blocked until the owner approves. */
  approvedAt: string | null;
  /** Set when the owner returned it to be corrected, until it is sent again. */
  sentBackAt: string | null; sentBackNote: string | null;
};

/** One batch awaiting owner approval — for the Batch-approval panel. */
export type PendingBatch = {
  id: string; label: string; month: string; sentAt: string;
  employees: number; net: number;
};

/** What saveDaysAction answers with, per person. */
export type SavedDays = { id: string; days: number | null; gross: number; pfAmount: number; esiAmount: number; tdsAmount: number; net: number };

/* ── One person's page ─────────────────────────────────────────────── */

export type Advance = {
  id: string; amount: number; givenOn: string; method: "cash" | "bank"; note: string | null;
  by: string | null; createdAt: string;
  cancelledAt: string | null; cancelledBy: string | null; cancelReason: string | null;
  /** Until when this viewer may cancel it: "always", a time, or null for never. */
  cancelUntil: "always" | string | null;
};

/** One month of one person's salary. */
export type PersonMonth = {
  id: string; month: string; status: "draft" | "paid"; paidAt: string | null; paidBy: string | null;
  /** Days worked, or days absent for a fixed salary. Null when neither was entered. */
  days: number | null; absent: number | null;
  gross: number; pf: number; esi: number; tds: number;
  overtime: number; bonus: number; otherCut: number; advance: number; net: number;
};

/** A line of the timeline. `lines` are the small print under it. */
export type PersonEvent = { id: string; at: string; tone: "good" | "money" | "plain" | "bad"; title: string; lines: string[]; by: string | null };

export type Person = {
  employee: SalaryEmployee;
  photoUrl: string | null;
  cardUrl: string;
  months: PersonMonth[];
  advances: Advance[];
  events: PersonEvent[];
};
