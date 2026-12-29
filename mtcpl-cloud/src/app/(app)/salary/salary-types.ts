// Shared types for the Employees department (mig 189 + 193 + 194). Plain module
// so both the server pages / data loaders and the client views can import them.

export type SalaryEmployee = {
  id: string; name: string; organization: string | null; designation: string | null; fatherName: string | null; phone: string | null; aadhaar: string | null;
  bankName: string | null; accountNumber: string | null; ifsc: string | null; beneficiaryName: string | null;
  monthlySalary: number; dailySalary: number | null; salaryType: "fixed" | "variable";
  /** Mig 197 — statutory minimum wage rate (₹/month), reference only, shown on the register. */
  minWageRate: number | null;
  pfEnabled: boolean; uan: string | null; pfPercent: number;
  esiEnabled: boolean; esiNumber: string | null; esiPercent: number;
  tdsEnabled: boolean; tdsPercent: number;
  joinedOn: string | null; isActive: boolean; notes: string | null;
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
  otherDeduction: number; addition: number; net: number;
  note: string | null; status: "draft" | "paid"; paidAt: string | null;
};

export type SalaryBatch = {
  id: string; label: string; status: "draft" | "paid";
  hdfcGeneratedAt: string | null; paidAt: string | null; createdAt: string;
  /** Mig 198 — owner approval. null = pending (HDFC CSV blocked until approved). */
  approvedAt: string | null;
};

/** One batch awaiting owner approval — for the Batch-approval panel. */
export type PendingBatch = {
  id: string; label: string; month: string; createdAt: string;
  employees: number; net: number;
  /** Daily-pay people whose days are not entered yet: their pay is still 0 in `net`. */
  noDays: number;
};

/** One PAID row (any month) — feeds the Records page (Salary paid / PF / ESI). */
export type PaidRow = { employeeId: string; month: string; net: number; pfAmount: number; esiAmount: number; paidAt: string | null };

/** What saveDaysAction answers with, per person. */
export type SavedDays = { id: string; days: number | null; gross: number; pfAmount: number; esiAmount: number; tdsAmount: number; net: number };
