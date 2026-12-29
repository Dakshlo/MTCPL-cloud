// Server-side data loaders for the Employees department pages (Employees ·
// Pay salary · Records). Shared so the three pages stay thin. Reads ONLY
// salary_employees / salary_payments / salary_batches.

import { compareUnits } from "@/lib/salary-units";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { SalaryEmployee, SalaryPaymentRow, SalaryBatch, PaidRow, PendingBatch } from "./salary-types";

type Admin = ReturnType<typeof createAdminSupabaseClient>;

export function mapEmployee(e: Record<string, unknown>): SalaryEmployee {
  return {
    id: String(e.id),
    name: String(e.name ?? ""),
    organization: (e.organization as string | null) ?? null,
    designation: (e.designation as string | null) ?? null,
    fatherName: (e.father_name as string | null) ?? null,
    phone: (e.phone as string | null) ?? null,
    aadhaar: (e.aadhaar as string | null) ?? null,
    bankName: (e.bank_name as string | null) ?? null,
    accountNumber: (e.account_number as string | null) ?? null,
    ifsc: (e.ifsc as string | null) ?? null,
    beneficiaryName: (e.beneficiary_name as string | null) ?? null,
    monthlySalary: Number(e.monthly_salary) || 0,
    dailySalary: e.daily_salary == null ? null : Number(e.daily_salary),
    minWageRate: e.min_wage_rate == null ? null : Number(e.min_wage_rate),
    salaryType: (e.salary_type as string) === "variable" ? "variable" : "fixed",
    pfEnabled: !!e.pf_enabled,
    uan: (e.uan as string | null) ?? null,
    pfPercent: Number.isFinite(Number(e.pf_percent)) ? Number(e.pf_percent) : 12,
    esiEnabled: !!e.esi_enabled,
    esiNumber: (e.esi_number as string | null) ?? null,
    esiPercent: Number.isFinite(Number(e.esi_percent)) ? Number(e.esi_percent) : 0.75,
    tdsEnabled: !!e.tds_enabled,
    tdsPercent: Number.isFinite(Number(e.tds_percent)) ? Number(e.tds_percent) : 10,
    joinedOn: (e.joined_on as string | null) ?? null,
    isActive: !!e.is_active,
    notes: (e.notes as string | null) ?? null,
  };
}

/** Employees + whether the department (mig 189) / ESI + daily-wage (mig 193/194)
 *  are on. Detects the newer columns with an explicit probe so it's right even
 *  with zero employees or a half-applied 193-but-not-194 DB. */
export async function loadEmployees(admin: Admin): Promise<{ employees: SalaryEmployee[]; needsMigration: boolean; needs193: boolean }> {
  const { data, error } = await admin
    .from("salary_employees").select("*").order("is_active", { ascending: false }).order("name").order("id");
  if (error) return { employees: [], needsMigration: true, needs193: false };
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  // Migs 193 / 194 / 196: a column that is missing is a key that is missing.
  // This used to be a second query, waited for on every page open.
  const needs193 = rows.length > 0 && ["esi_enabled", "daily_salary", "tds_enabled"].some((k) => !(k in rows[0]));
  return { employees: rows.map(mapEmployee), needsMigration: false, needs193 };
}

export function orgOptions(employees: SalaryEmployee[]): string[] {
  return [...new Set(employees.map((e) => (e.organization ?? "").trim()).filter(Boolean))].sort(compareUnits);
}
export function desigOptions(employees: SalaryEmployee[]): string[] {
  return [...new Set(["Worker", ...employees.map((e) => (e.designation ?? "").trim()).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
}

/** Everything the Pay salary page needs for a month. The three reads do not
 *  depend on each other, so they are made together: one wait, not five. */
export async function loadPayMonth(admin: Admin, monthKey: string) {
  const [people, rows, batches] = await Promise.all([
    loadEmployees(admin),
    admin.from("salary_payments").select("*").eq("month", monthKey),
    loadBatches(admin, monthKey),
  ]);
  return {
    ...people,
    monthRows: rows.error ? [] : monthRowsFrom((rows.data ?? []) as Array<Record<string, unknown>>, people.employees),
    batches: batches.batches,
    needs193: people.needs193 || batches.needs193,
    needs198: batches.needs198,
  };
}

function monthRowsFrom(data: Array<Record<string, unknown>>, employees: SalaryEmployee[]): SalaryPaymentRow[] {
  const empOf = new Map(employees.map((e) => [e.id, e] as const));
  return data.map((r) => {
    const emp = empOf.get(String(r.employee_id));
    return {
      id: String(r.id),
      employeeId: String(r.employee_id),
      employeeName: emp?.name ?? "—",
      fatherName: emp?.fatherName ?? null,
      accountNumber: emp?.accountNumber ?? null,
      organization: emp?.organization ?? null,
      designation: emp?.designation ?? null,
      salaryType: emp?.salaryType ?? "fixed",
      monthlySalary: emp?.monthlySalary ?? 0,
      dailySalary: emp?.dailySalary ?? null,
      pfEnabled: emp?.pfEnabled ?? false,
      pfPercent: emp?.pfPercent ?? 12,
      esiEnabled: emp?.esiEnabled ?? false,
      esiPercent: emp?.esiPercent ?? 0.75,
      tdsEnabled: emp?.tdsEnabled ?? false,
      tdsPercent: emp?.tdsPercent ?? 10,
      hasBank: !!(emp?.accountNumber && emp?.ifsc && (emp?.beneficiaryName || emp?.name)),
      batchId: (r.batch_id as string | null) ?? null,
      gross: Number(r.gross) || 0,
      pfAmount: Number(r.pf_amount) || 0,
      esiAmount: Number(r.esi_amount) || 0,
      tdsAmount: Number(r.tds_amount) || 0,
      otAmount: Number(r.ot_amount) || 0,
      otHours: r.ot_hours == null ? null : Number(r.ot_hours),
      advance: Number(r.advance) || 0,
      attendanceDays: r.attendance_days == null ? null : Number(r.attendance_days),
      remarks: (r.remarks as string | null) ?? null,
      otherDeduction: Number(r.other_deduction) || 0,
      addition: Number(r.addition) || 0,
      net: Number(r.net) || 0,
      note: (r.note as string | null) ?? null,
      status: (r.status as "draft" | "paid") ?? "draft",
      paidAt: (r.paid_at as string | null) ?? null,
    };
    // The id settles two people with one name. Without it they came back in
    // whatever order the database last wrote them, and swapped places on the
    // screen while somebody was typing their days.
  }).sort((a, b) => a.employeeName.localeCompare(b.employeeName) || a.id.localeCompare(b.id));
}

export async function loadBatches(admin: Admin, monthKey: string): Promise<{ batches: SalaryBatch[]; needs193: boolean; needs198: boolean }> {
  const { data, error } = await admin
    .from("salary_batches").select("*").eq("month", monthKey).order("created_at", { ascending: true });
  if (error) return { batches: [], needs193: true, needs198: true };
  const raw = (data ?? []) as Array<Record<string, unknown>>;
  // Mig 198's approval column. Without it approval is off and the bank file
  // still works. Read off the row, not asked for in a second query.
  const needs198 = raw.length > 0 && !("approved_at" in raw[0]);
  const batches = raw.map((b) => ({
    id: String(b.id),
    label: String(b.label ?? "Batch"),
    status: (b.status as string) === "paid" ? ("paid" as const) : ("draft" as const),
    hdfcGeneratedAt: (b.hdfc_generated_at as string | null) ?? null,
    paidAt: (b.paid_at as string | null) ?? null,
    createdAt: String(b.created_at ?? ""),
    approvedAt: (b.approved_at as string | null) ?? null,
  }));
  return { batches, needs193: false, needs198 };
}

/** Every salary batch awaiting owner approval (across all months), newest first,
 *  with its employee count + total net — for the Batch-approval panel. Returns []
 *  (not an error) when mig 198 hasn't run yet. */
export async function loadPendingApprovalBatches(admin: Admin): Promise<PendingBatch[]> {
  const { data, error } = await admin
    .from("salary_batches").select("id, label, month, created_at").is("approved_at", null).order("created_at", { ascending: false });
  if (error) return [];
  const batches = (data ?? []) as Array<Record<string, unknown>>;
  if (batches.length === 0) return [];
  const ids = batches.map((b) => String(b.id));
  const { data: rows } = await admin
    .from("salary_payments").select("batch_id, net, attendance_days, salary_employees(salary_type)").in("batch_id", ids);
  const agg = new Map<string, { employees: number; net: number; noDays: number }>();
  type Emp = { salary_type: string | null };
  for (const r of (rows ?? []) as unknown as Array<{ batch_id: string; net: number; attendance_days: number | null; salary_employees: Emp | Emp[] | null }>) {
    const a = agg.get(r.batch_id) ?? { employees: 0, net: 0, noDays: 0 };
    const e = Array.isArray(r.salary_employees) ? r.salary_employees[0] : r.salary_employees;
    a.employees += 1; a.net += Number(r.net) || 0;
    if (e?.salary_type === "variable" && r.attendance_days == null) a.noDays += 1;
    agg.set(r.batch_id, a);
  }
  return batches.map((b) => {
    const a = agg.get(String(b.id)) ?? { employees: 0, net: 0, noDays: 0 };
    return { id: String(b.id), label: String(b.label ?? "Batch"), month: String(b.month ?? "").slice(0, 7), createdAt: String(b.created_at ?? ""), employees: a.employees, net: a.net, noDays: a.noDays };
  });
}

// ── Register of Wages (Form 11) — one shared computation for the Excel route
// AND the in-app preview page, so they never disagree. ──────────────────
export const REG_NO_ORG = "(No organization)";
export const REG_NO_DESIG = "(No designation)";
const MONTHS_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export type WageRegRow = {
  sr: number; name: string; father: string; org: string; desig: string;
  variable: boolean; rate: number; minWage: number; attendance: number | null;
  basic: number; allow: number; gross: number;
  esi: number; pf: number; tds: number; ded: number; net: number;
  paidAt: string | null;
};
export type WageRegister = {
  ok: true;
  rows: WageRegRow[];
  totals: { basic: number; allow: number; gross: number; esi: number; pf: number; tds: number; ded: number; net: number };
  year: number; mon: number; monthName: string; periodStr: string;
  scope: string | null;
} | { ok: false; error: string };

const rn2 = (x: number) => Math.round((Number(x) || 0) * 100) / 100;

/** The month's PAID employees as a Register of Wages, scoped All / by
 *  organization / by designation. Net = gross(6+7) − (ESI+PF+TDS) — the
 *  statutory figure (advances aren't on this form). */
export async function loadWageRegister(
  admin: Admin,
  monthYm: string,
  opts: { organizations?: string[] | null; designations?: string[] | null },
): Promise<WageRegister> {
  const m = /^(\d{4})-(\d{2})/.exec(monthYm ?? "");
  if (!m) return { ok: false, error: "Bad month." };
  const year = Number(m[1]), mon = Number(m[2]);
  const monthKey = `${m[1]}-${m[2]}-01`;
  const lastDay = new Date(year, mon, 0).getDate();
  const periodStr = `01-${m[2]}-${m[1]} to ${String(lastDay).padStart(2, "0")}-${m[2]}-${m[1]}`;

  const wantOrgs = opts.organizations && opts.organizations.length ? new Set(opts.organizations) : null;
  const wantDesigs = opts.designations && opts.designations.length ? new Set(opts.designations) : null;

  const { data, error } = await admin
    .from("salary_payments")
    .select("gross, pf_amount, esi_amount, tds_amount, ot_amount, addition, net, attendance_days, paid_at, salary_employees(*)")
    .eq("month", monthKey)
    .eq("status", "paid");
  if (error) return { ok: false, error: error.message };

  type Emp = Record<string, unknown>;
  type Src = { gross: number; pf_amount: number; esi_amount: number; tds_amount: number; ot_amount: number; addition: number; net: number; attendance_days: number | null; paid_at: string | null; salary_employees: Emp | Emp[] | null };
  let raw = ((data ?? []) as unknown as Src[]).map((r) => {
    const e = (Array.isArray(r.salary_employees) ? r.salary_employees[0] : r.salary_employees) ?? {};
    const org = ((e.organization as string | null) ?? "").trim();
    const desig = ((e.designation as string | null) ?? "").trim();
    const variable = (e.salary_type as string) === "variable";
    return {
      name: String(e.name ?? "—"), father: (e.father_name as string | null) ?? "",
      org, desig, variable,
      rate: variable ? Number(e.daily_salary) || 0 : Number(e.monthly_salary) || 0,
      minWage: Number(e.min_wage_rate) || 0,
      attendance: r.attendance_days,
      basic: Number(r.gross) || 0, allow: (Number(r.ot_amount) || 0) + (Number(r.addition) || 0),
      pf: Number(r.pf_amount) || 0, esi: Number(r.esi_amount) || 0, tds: Number(r.tds_amount) || 0,
      paidAt: r.paid_at,
    };
  });
  if (wantOrgs) raw = raw.filter((r) => wantOrgs.has(r.org || REG_NO_ORG));
  if (wantDesigs) raw = raw.filter((r) => wantDesigs.has(r.desig || REG_NO_DESIG));
  raw.sort((a, b) => compareUnits(a.org, b.org) || (a.desig || "~").localeCompare(b.desig || "~") || a.name.localeCompare(b.name));

  const totals = { basic: 0, allow: 0, gross: 0, esi: 0, pf: 0, tds: 0, ded: 0, net: 0 };
  const rows: WageRegRow[] = raw.map((r, i) => {
    const gross = rn2(r.basic + r.allow);
    const ded = rn2(r.esi + r.pf + r.tds);
    const net = rn2(gross - ded);
    totals.basic += r.basic; totals.allow += r.allow; totals.gross += gross;
    totals.esi += r.esi; totals.pf += r.pf; totals.tds += r.tds; totals.ded += ded; totals.net += net;
    return { sr: i + 1, ...r, gross, ded, net };
  });
  Object.keys(totals).forEach((k) => (totals[k as keyof typeof totals] = rn2(totals[k as keyof typeof totals])));

  const scope = wantOrgs ? `Organization: ${[...wantOrgs].join(", ")}` : wantDesigs ? `Designation: ${[...wantDesigs].join(", ")}` : null;
  return { ok: true, rows, totals, year, mon, monthName: MONTHS_FULL[mon - 1], periodStr, scope };
}

/** Every PAID row (all months) — paged past PostgREST's 1000-row cap. */
export async function loadPaidRows(admin: Admin): Promise<PaidRow[]> {
  const out: PaidRow[] = [];
  for (let off = 0; off < 100_000; off += 1000) {
    const { data, error } = await admin
      .from("salary_payments").select("*").eq("status", "paid").order("month", { ascending: false }).order("id").range(off, off + 999);
    if (error) break;
    const chunk = ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      employeeId: String(r.employee_id),
      month: String(r.month),
      net: Number(r.net) || 0,
      pfAmount: Number(r.pf_amount) || 0,
      esiAmount: Number(r.esi_amount) || 0,
      paidAt: (r.paid_at as string | null) ?? null,
    }));
    out.push(...chunk);
    if (chunk.length < 1000) break;
  }
  return out;
}
