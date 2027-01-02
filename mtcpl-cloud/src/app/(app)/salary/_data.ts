// Server-side data loaders for the Employees department pages (Employees ·
// one person · Pay salary). Shared so the pages stay thin. Reads ONLY the
// salary_* tables, and audit_logs + profiles for who did what.

import { advanceOpenTo, daysPresent, NO_ADVANCE, type AdvanceStanding } from "@/lib/salary-permissions";
import { compareUnits } from "@/lib/salary-units";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { dayLong, daysText, inr, monthLabel, todayIst } from "./salary-format";
import type { Advance, CashPayment, Person, PersonEvent, PersonMonth, SalaryEmployee, SalaryPaymentRow, SalaryBatch, PendingBatch } from "./salary-types";

type Admin = ReturnType<typeof createAdminSupabaseClient>;

export const PHOTO_BUCKET = "employee-photos";
/** What the QR on a card opens. Written out, not read from an env var: the
 *  card stays in somebody's pocket for years after a setting is changed. */
const CARD_URL = "https://mtcpl.org/e/";

/** Every row of a query, past PostgREST's silent 1000-row cut. Throws,
 *  because an advance that failed to load must not read as "no advance". */
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    const chunk = (data ?? []) as T[];
    out.push(...chunk);
    if (chunk.length < 1000) return out;
  }
}

/** Where everybody's advance stands, or one person's. */
export async function loadAdvanceStandings(admin: Admin, employeeId?: string): Promise<Map<string, AdvanceStanding>> {
  const [given, cut] = await Promise.all([
    allRows<{ employee_id: string; amount: number }>((a, b) => {
      const q = admin.from("salary_advances").select("employee_id, amount").is("cancelled_at", null).order("id").range(a, b);
      return employeeId ? q.eq("employee_id", employeeId) : q;
    }),
    allRows<{ employee_id: string; advance: number; status: string }>((a, b) => {
      const q = admin.from("salary_payments").select("employee_id, advance, status").gt("advance", 0).order("id").range(a, b);
      return employeeId ? q.eq("employee_id", employeeId) : q;
    }),
  ]);
  const out = new Map<string, AdvanceStanding>();
  const of = (id: string) => { const a = out.get(id) ?? { ...NO_ADVANCE }; out.set(id, a); return a; };
  for (const g of given) of(String(g.employee_id)).given += Number(g.amount) || 0;
  for (const c of cut) of(String(c.employee_id))[c.status === "paid" ? "cut" : "planned"] += Number(c.advance) || 0;
  return out;
}

export function mapEmployee(e: Record<string, unknown>): SalaryEmployee {
  return {
    id: String(e.id),
    code: String(e.emp_code ?? ""),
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
    cashOnly: !!e.cash_only,
    bloodGroup: (e.blood_group as string | null) ?? null,
    emergencyPhone: (e.emergency_phone as string | null) ?? null,
  };
}

/** Employees + whether the department (mig 189) / ESI + daily-wage (mig 193/194)
 *  are on. Detects the newer columns with an explicit probe so it's right even
 *  with zero employees or a half-applied 193-but-not-194 DB.
 *
 *  People paid only in cash are left out unless `everyone` is asked for. Only
 *  the Cash Employees pages may ask: the office must not see that they exist. */
export async function loadEmployees(admin: Admin, everyone = false): Promise<{ employees: SalaryEmployee[]; needsMigration: boolean; needs193: boolean }> {
  const all = admin.from("salary_employees").select("*").order("is_active", { ascending: false }).order("name").order("id");
  const { data, error } = await (everyone ? all : all.eq("cash_only", false));
  if (error) return { employees: [], needsMigration: true, needs193: false };
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  // Migs 193 / 194 / 196: a column that is missing is a key that is missing.
  // This used to be a second query, waited for on every page open.
  const needs193 = rows.length > 0 && ["esi_enabled", "daily_salary", "tds_enabled"].some((k) => !(k in rows[0]));
  return { employees: rows.map(mapEmployee), needsMigration: false, needs193 };
}

export function orgOptions(employees: Array<{ organization: string | null }>): string[] {
  return [...new Set(employees.map((e) => (e.organization ?? "").trim()).filter(Boolean))].sort(compareUnits);
}
export function desigOptions(employees: Array<{ designation: string | null }>): string[] {
  return [...new Set(["Worker", ...employees.map((e) => (e.designation ?? "").trim()).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
}

/** Everything the Pay salary page needs for a month. The reads do not
 *  depend on each other, so they are made together: one wait, not five. */
export async function loadPayMonth(admin: Admin, monthKey: string) {
  const [people, rows, batches, advances] = await Promise.all([
    loadEmployees(admin),
    admin.from("salary_payments").select("*").eq("month", monthKey),
    loadBatches(admin, monthKey),
    loadAdvanceStandings(admin),
  ]);
  const all = rows.error ? [] : ((rows.data ?? []) as Array<Record<string, unknown>>);
  // A month settled in cash is not the bank's, also when the person is paid
  // by bank now: they are neither in the list nor left to start.
  const inCash = new Set(all.filter((r) => r.cash_row).map((r) => String(r.employee_id)));
  return {
    ...people,
    employees: people.employees.filter((e) => !inCash.has(e.id)),
    monthRows: monthRowsFrom(all.filter((r) => !r.cash_row), people.employees, advances),
    batches: batches.batches,
    needs193: people.needs193 || batches.needs193,
    needs198: batches.needs198,
  };
}

function monthRowsFrom(data: Array<Record<string, unknown>>, employees: SalaryEmployee[], advances: Map<string, AdvanceStanding>): SalaryPaymentRow[] {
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
      advanceOpen: advanceOpenTo(advances.get(String(r.employee_id)) ?? NO_ADVANCE, r.status === "paid" ? 0 : Number(r.advance) || 0),
      attendanceDays: r.attendance_days == null ? null : Number(r.attendance_days),
      absentDays: r.absent_days == null ? null : Number(r.absent_days),
      remarks: (r.remarks as string | null) ?? null,
      otherDeduction: Number(r.other_deduction) || 0,
      addition: Number(r.addition) || 0,
      cashPaid: Number(r.cash_paid) || 0,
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
    // Whatever is approved was sent, also if it was approved on the day
    // sent_at arrived, by a page loaded before it.
    sentAt: (b.sent_at as string | null) ?? (b.approved_at as string | null) ?? null,
    approvedAt: (b.approved_at as string | null) ?? null,
    sentBackAt: (b.sent_back_at as string | null) ?? null,
    sentBackNote: (b.sent_back_note as string | null) ?? null,
  }));
  return { batches, needs193: false, needs198 };
}

/** Every batch that was sent to the owner and is not approved yet, newest
 *  first, with how many people and how much. */
export async function loadPendingApprovalBatches(admin: Admin): Promise<PendingBatch[]> {
  const { data, error } = await admin
    .from("salary_batches").select("id, label, month, sent_at").is("approved_at", null).not("sent_at", "is", null).order("sent_at", { ascending: false });
  if (error) throw new Error(error.message);
  const batches = (data ?? []) as Array<{ id: string; label: string | null; month: string; sent_at: string }>;
  if (batches.length === 0) return [];
  const rows = await allRows<{ batch_id: string; net: number }>((a, b) =>
    admin.from("salary_payments").select("batch_id, net").in("batch_id", batches.map((x) => x.id)).order("id").range(a, b));
  const sum = new Map<string, { employees: number; net: number }>();
  for (const r of rows) {
    const x = sum.get(r.batch_id) ?? { employees: 0, net: 0 };
    x.employees += 1; x.net += Number(r.net) || 0;
    sum.set(r.batch_id, x);
  }
  return batches.map((b) => ({ id: b.id, label: b.label ?? "Batch", month: b.month.slice(0, 7), sentAt: b.sent_at, ...(sum.get(b.id) ?? { employees: 0, net: 0 }) }));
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
    .select("gross, pf_amount, esi_amount, tds_amount, ot_amount, addition, net, attendance_days, absent_days, paid_at, salary_employees(*)")
    .eq("month", monthKey)
    .eq("cash_row", false)
    .eq("status", "paid");
  if (error) return { ok: false, error: error.message };

  type Emp = Record<string, unknown>;
  type Src = { gross: number; pf_amount: number; esi_amount: number; tds_amount: number; ot_amount: number; addition: number; net: number; attendance_days: number | null; absent_days: number | null; paid_at: string | null; salary_employees: Emp | Emp[] | null };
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
      attendance: daysPresent({ salaryType: variable ? "variable" : "fixed", attendanceDays: r.attendance_days, absentDays: r.absent_days }, monthKey),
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

// ── One person's page ───────────────────────────────────────────────

/**
 * Everything known about one person, for /salary/employee/[id] and, with
 * `cashSide`, for the Cash Employees pages.
 *
 * The office sees how much of a salary was already paid in cash, because
 * the rest is theirs to pay. Who paid it, notes, and anything refused or
 * cancelled stay on the cash side, and so do people paid only in cash.
 */
export async function loadPerson(admin: Admin, id: string, isBoss: boolean, cashSide = false): Promise<Person | null> {
  type Row = Record<string, unknown>;
  const [emp, pays, advs, logs, paidCash] = await Promise.all([
    admin.from("salary_employees").select("*").eq("id", id).maybeSingle(),
    allRows<Row>((a, b) => admin.from("salary_payments").select("*").eq("employee_id", id).order("month", { ascending: false }).range(a, b)),
    allRows<Row>((a, b) => admin.from("salary_advances").select("*").eq("employee_id", id).order("created_at").range(a, b)),
    allRows<Row>((a, b) => admin.from("audit_logs").select("id, user_id, action, details, created_at").eq("entity_type", "salary_employee").eq("entity_id", id).order("created_at").range(a, b)),
    allRows<Row>((a, b) => admin.from("salary_cash_payments").select("*").eq("employee_id", id).order("created_at").order("id").range(a, b)),
  ]);
  if (emp.error) throw new Error(emp.error.message);
  if (!emp.data) return null;
  const e = emp.data as Row;
  if (e.cash_only && !cashSide) return null;
  const employee = mapEmployee(e);
  const str = (v: unknown) => (v == null || v === "" ? null : String(v));
  const num = (v: unknown) => Number(v) || 0;

  const who = [...new Set([
    e.created_by, ...pays.map((p) => p.paid_by), ...advs.flatMap((a) => [a.created_by, a.cancelled_by]), ...logs.map((l) => l.user_id),
    ...(cashSide ? paidCash.flatMap((c) => [c.created_by, c.decided_by, c.cancelled_by]) : []),
  ].map(str).filter((x): x is string => !!x))];
  const photoPath = str(e.photo_path);
  const [names, photo] = await Promise.all([
    who.length ? admin.from("profiles").select("id, full_name").in("id", who) : null,
    photoPath ? admin.storage.from(PHOTO_BUCKET).createSignedUrl(photoPath, 6 * 3600) : null,
  ]);
  const nameOf = new Map(((names?.data ?? []) as Array<{ id: string; full_name: string | null }>).map((p) => [p.id, (p.full_name ?? "").trim()] as const));
  const by = (v: unknown) => nameOf.get(String(v ?? "")) || null;

  const months: PersonMonth[] = pays.map((p) => ({
    id: String(p.id), month: String(p.month).slice(0, 7), status: p.status === "paid" ? "paid" : "draft",
    paidAt: str(p.paid_at), paidBy: by(p.paid_by),
    days: p.attendance_days == null ? null : num(p.attendance_days), absent: p.absent_days == null ? null : num(p.absent_days),
    gross: num(p.gross), pf: num(p.pf_amount), esi: num(p.esi_amount), tds: num(p.tds_amount),
    overtime: num(p.ot_amount), bonus: num(p.addition), otherCut: num(p.other_deduction), advance: num(p.advance),
    cashPaid: num(p.cash_paid), net: num(p.net), cashRow: !!p.cash_row,
  }));

  const cash: CashPayment[] = paidCash.map((c) => ({
    id: String(c.id), entryId: str(c.ledger_entry_id), advanceId: str(c.advance_id), kind: c.kind === "advance" ? "advance" : "salary", month: c.month ? String(c.month).slice(0, 7) : null,
    amount: num(c.amount), givenOn: String(c.given_on), note: str(c.note), status: c.status as CashPayment["status"],
    at: String(c.created_at), by: by(c.created_by),
    endedAt: str(c.cancelled_at) ?? str(c.decided_at), endedBy: by(c.cancelled_by) ?? by(c.decided_by), reason: str(c.cancel_reason),
  }));
  // Cancelled where the cash is put back, never on its own.
  const fromLedger = new Set(paidCash.map((c) => str(c.advance_id)));

  const advances: Advance[] = advs.map((a) => ({
    id: String(a.id), amount: num(a.amount), givenOn: String(a.given_on), method: a.method === "bank" ? "bank" : "cash",
    // What was written on the ledger is for the ledger's people.
    note: !cashSide && fromLedger.has(String(a.id)) ? null : str(a.note),
    by: !cashSide && fromLedger.has(String(a.id)) ? null : by(a.created_by), createdAt: String(a.created_at),
    cancelledAt: str(a.cancelled_at), cancelledBy: !cashSide && fromLedger.has(String(a.id)) ? null : by(a.cancelled_by), cancelReason: str(a.cancel_reason),
    cancelUntil: a.cancelled_at || fromLedger.has(String(a.id)) ? null : cancelAdvanceUntil(String(a.created_at), isBoss),
  }));

  return {
    employee, months, advances, cash: cashSide ? cash : [],
    photoUrl: photo?.data?.signedUrl ?? null,
    cardUrl: CARD_URL + String(e.card_token ?? ""),
    events: personEvents({ employee, months, advances, cash, cashSide, logs, createdAt: String(e.created_at), createdBy: by(e.created_by), by }),
  };
}

/** How long the office has to take back an advance it just typed. */
const ADVANCE_FIX_MS = 5 * 60_000;

/**
 * Until when an advance may still be cancelled. By the owner and developer:
 * always. By the office: for five minutes, enough to see a wrong figure,
 * too short to undo what was really paid.
 */
export function cancelAdvanceUntil(createdAt: string, isBoss: boolean): "always" | string | null {
  if (isBoss) return "always";
  const until = new Date(createdAt).getTime() + ADVANCE_FIX_MS;
  return Date.now() < until ? new Date(until).toISOString() : null;
}

/** The timeline, newest first, in the words the office uses. */
/** What the Cash Employees form knows of a person. */
const CASH_FIELDS = new Set(["Name", "Father / husband", "Phone", "Organization", "Designation", "Salary type", "Monthly salary", "Daily salary"]);

function personEvents({ employee, months, advances, cash, cashSide, logs, createdAt, createdBy, by }: {
  employee: SalaryEmployee; months: PersonMonth[]; advances: Advance[]; cash: CashPayment[]; cashSide: boolean; logs: Array<Record<string, unknown>>;
  createdAt: string; createdBy: string | null; by: (v: unknown) => string | null;
}): PersonEvent[] {
  const out: PersonEvent[] = [];
  // Written by the Cash Employees pages under names that page search and
  // the AI leave out. On the timeline they are the same things.
  logs = logs.map((l) => ({ ...l, action: String(l.action).replace(/^ledger_employee_/, "salary_employee_") }));
  // People brought in from Excel have no line of their own in the log.
  if (!logs.some((l) => l.action === "salary_employee_added")) {
    out.push({ id: "added", at: createdAt, tone: "plain", title: "Employee added", lines: [], by: createdBy });
  }
  const figure = (v: string) => (/^\d+(\.\d+)?$/.test(v) && v.length < 9 ? Number(v).toLocaleString("en-IN") : v || "empty");
  for (const l of logs) {
    const base = { id: `log-${l.id}`, at: String(l.created_at), by: by(l.user_id) };
    if (l.action === "salary_employee_added") out.push({ ...base, tone: "plain", title: "Employee added", lines: [] });
    if (l.action === "salary_employee_activated") out.push({ ...base, tone: "plain", title: "Made active again", lines: [] });
    if (l.action === "salary_employee_deactivated") out.push({ ...base, tone: "bad", title: "Made inactive", lines: [] });
    if (l.action === "salary_employee_photo") out.push({ ...base, tone: "plain", title: "Photo changed", lines: [] });
    if (l.action === "salary_employee_updated") {
      const all = (l.details as { changes?: Array<{ field: string; from: string; to: string }> } | null)?.changes ?? [];
      // Bank account, Aadhaar, PF: the office's, and not for the ledger's people.
      const c = cashSide ? all.filter((x) => CASH_FIELDS.has(x.field)) : all;
      if (c.length) out.push({ ...base, tone: "plain", title: c.length === 1 ? `${c[0].field} changed` : "Details changed", lines: c.map((x) => `${c.length === 1 ? "" : `${x.field}: `}${figure(x.from)} → ${figure(x.to)}`) });
    }
  }
  for (const a of advances) {
    const day = todayIst(new Date(a.createdAt).getTime()) === a.givenOn ? "" : `given on ${dayLong(a.givenOn)}`;
    out.push({ id: `adv-${a.id}`, at: a.createdAt, tone: "money", title: `Advance given ${inr(a.amount)}`, lines: [[a.method === "bank" ? "By bank" : "In cash", day].filter(Boolean).join(", "), a.note ?? ""].filter(Boolean), by: a.by });
    if (a.cancelledAt) out.push({ id: `advx-${a.id}`, at: a.cancelledAt, tone: "bad", title: `Advance of ${inr(a.amount)} cancelled`, lines: [a.cancelReason ?? ""].filter(Boolean), by: a.cancelledBy });
  }
  for (const m of months) {
    if (m.status !== "paid" || !m.paidAt) continue;
    if (m.cashPaid > 0 && m.net === 0) {
      // Paid in one go: the payment's own line says it all.
      if (m.cashRow && !m.advance && cash.filter((c) => c.status === "confirmed" && c.month === m.month.slice(0, 7)).length === 1) continue;
      out.push({ id: `pay-${m.id}`, at: m.paidAt, tone: "good", title: `${monthLabel(m.month)} salary complete`, lines: [`${inr(m.cashPaid)} paid in cash`, m.advance ? `Advance cut ${inr(m.advance)}` : ""].filter(Boolean), by: m.cashRow ? null : m.paidBy });
      continue;
    }
    const days = employee.salaryType === "variable" ? (m.days ? `${daysText(m.days)} worked` : "") : m.absent ? `${daysText(m.absent)} absent` : "";
    out.push({ id: `pay-${m.id}`, at: m.paidAt, tone: "good", title: `Salary paid ${inr(m.net)}`, lines: [[monthLabel(m.month), days].filter(Boolean).join(", "), m.advance ? `Advance cut ${inr(m.advance)}` : ""].filter(Boolean), by: m.paidBy });
  }
  for (const c of cash) {
    const what = c.kind === "salary" && c.month ? `${monthLabel(c.month)} salary` : "Advance";
    if (!cashSide) {
      if (c.kind === "salary" && c.status === "confirmed") out.push({ id: `cash-${c.id}`, at: c.at, tone: "good", title: `Salary paid ${inr(c.amount)}`, lines: [`Part of ${monthLabel(c.month!)}, in cash`], by: null });
      continue;
    }
    const note = c.note ? [c.note] : [];
    if (c.status === "pending") out.push({ id: `cash-${c.id}`, at: c.at, tone: "money", title: `${inr(c.amount)} waiting for approval`, lines: [what, ...note], by: c.by });
    if (c.status === "rejected") out.push({ id: `cash-${c.id}`, at: c.endedAt ?? c.at, tone: "bad", title: `${inr(c.amount)} not approved`, lines: [what, ...note], by: c.endedBy });
    // An advance has its own line above, as it has when the office gives it.
    if (c.kind === "salary" && (c.status === "confirmed" || c.status === "cancelled")) out.push({ id: `cash-${c.id}`, at: c.at, tone: "good", title: `Salary paid ${inr(c.amount)}`, lines: [`${monthLabel(c.month!)}, in cash`, ...note], by: c.by });
    if (c.kind === "salary" && c.status === "cancelled") out.push({ id: `cashx-${c.id}`, at: c.endedAt ?? c.at, tone: "bad", title: `Payment of ${inr(c.amount)} cancelled`, lines: [what, c.reason ?? ""].filter(Boolean), by: c.endedBy });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
