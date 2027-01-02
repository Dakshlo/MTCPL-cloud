"use server";

/**
 * Cash Employees — what can be done there (mig 260).
 *
 * Open to whoever may open the personal ledger, and to nobody else. Every
 * rupee paid here is a payment from the ledger's Office account: the two are
 * written in one step by the database, so neither can exist without the
 * other. The manager's payments wait for the owner, as all their entries do.
 *
 * Audit names start with ledger_, which page search and the AI leave out.
 */

import { redirect, RedirectType } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { ledgerScope } from "@/lib/ledger-access";
import { advanceOpenTo, daysInSalaryMonth, earnedSalary, NO_ADVANCE } from "@/lib/salary-permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { loadAdvanceStandings, mapEmployee } from "../../salary/_data";
import { inr, monthLabel } from "../../salary/salary-format";
import type { SalaryEmployee } from "../../salary/salary-types";
import { loadPayInfo, payMonths } from "./_data";
import type { PayInfo } from "./types";

type Admin = ReturnType<typeof createAdminSupabaseClient>;
const HOME = "/x3k9q27z/employees";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const txt = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === "string" ? v.trim() : ""; };
const num = (fd: FormData, k: string) => { const n = Number(txt(fd, k).replace(/,/g, "")); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };

async function guard() {
  const { profile } = await requireAuth();
  const scope = ledgerScope(profile);
  if (!scope) redirect("/");
  return { profile, by: UUID.test(profile.id) ? profile.id : null, boss: scope === "both", admin: createAdminSupabaseClient() };
}

/** Back to the screen it was pressed on: the ledger, a person, or the list. */
function goBack(fd: FormData, toast: string): never {
  revalidatePath("/x3k9q27z", "layout");
  revalidatePath("/salary", "layout");
  const q = new URLSearchParams();
  let path = HOME;
  if (txt(fd, "return_to") === "ledger") path = "/x3k9q27z";
  else if (UUID.test(txt(fd, "return_person"))) path = `${HOME}/${txt(fd, "return_person")}`;
  else for (const k of ["month", "unit", "desig"] as const) { const v = txt(fd, `return_${k}`).slice(0, 120); if (v) q.set(k, v); }
  q.set("toast", toast);
  redirect(`${path}?${q}`, RedirectType.replace);
}

async function personOf(admin: Admin, id: string): Promise<SalaryEmployee | null> {
  if (!UUID.test(id)) return null;
  const { data, error } = await admin.from("salary_employees").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapEmployee(data as Record<string, unknown>) : null;
}

/* ── Paying ────────────────────────────────────────────────────────── */

/** For the Pay box, each time it opens. */
export async function payInfoAction(id: string): Promise<PayInfo | null> {
  const { admin } = await guard();
  return UUID.test(id) ? loadPayInfo(admin, id) : null;
}

/** Names to choose from on the ledger. */
export async function payeesAction(): Promise<Array<{ id: string; name: string; fatherName: string | null; organization: string | null; designation: string | null }>> {
  const { admin } = await guard();
  const { data, error } = await admin.from("salary_employees").select("id, name, father_name, organization, designation").eq("is_active", true).order("name").order("id");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<Record<string, string | null>>).map((e) => ({ id: e.id!, name: e.name ?? "", fatherName: e.father_name, organization: e.organization, designation: e.designation }));
}

/**
 * Days and the advance to cut, for a month that is settled in cash. The
 * month's row is made here if there is none. Returns why not, or null.
 *
 * For somebody paid by bank both belong to the office, on Pay salary.
 */
async function saveMonth(admin: Admin, e: SalaryEmployee, ym: string, change: { days?: number | null; advance?: number }, by: string | null): Promise<string | null> {
  const month = `${ym}-01`;
  const read = async () => {
    const { data, error } = await admin.from("salary_payments").select("id, cash_row, status, attendance_days, absent_days, advance").eq("employee_id", e.id).eq("month", month).maybeSingle();
    if (error) throw new Error(error.message);
    return data as { id: string; cash_row: boolean; status: string; attendance_days: number | null; absent_days: number | null; advance: number } | null;
  };
  let row = await read();
  if (!row && e.cashOnly) {
    // Two screens at once: the second finds the first one's row.
    await admin.from("salary_payments").insert({ employee_id: e.id, month, gross: 0, status: "draft", cash_row: true, created_by: by } as never);
    row = await read();
  }
  if (!row || !row.cash_row) return "the days and cuts of this person are entered by the office on Pay salary";

  const daily = e.salaryType === "variable";
  const days = change.days !== undefined ? change.days : daily ? row.attendance_days : row.absent_days;
  const max = daysInSalaryMonth(month);
  if (days != null && !(days >= 0 && days <= max)) return `${monthLabel(ym)} has ${max} days`;
  const gross = earnedSalary({ monthlySalary: e.monthlySalary, dailySalary: e.dailySalary, salaryType: e.salaryType, attendanceDays: daily ? days : null, absentDays: daily ? null : days, monthKey: month });
  const was = Number(row.advance) || 0;
  const advance = change.advance ?? was;
  if (advance !== was) {
    const open = advanceOpenTo((await loadAdvanceStandings(admin, e.id)).get(e.id) ?? NO_ADVANCE, was);
    if (advance < 0 || advance > open) return `only ${inr(open)} of advance is left to cut`;
    if (daily && days == null) return "enter the days first, then cut the advance";
    if (advance > gross) return `the advance to cut is more than the pay of ${inr(gross)}`;
  }
  const { error } = await admin.from("salary_payments").update({ gross, advance, ...(daily ? { attendance_days: days } : { absent_days: days }) } as never).eq("id", row.id).eq("cash_row", true);
  if (error) return error.message;
  // Complete, or open again: decided from what is left now.
  const { error: sErr } = await admin.rpc("ledger_cash_settle" as never, { p_employee: e.id, p_month: month, p_by: by } as never);
  if (sErr) return sErr.message;
  void logAudit(by ?? "", "ledger_cash_month", "salary_employee", e.id, { month, days, gross, advance, was_advance: was });
  return null;
}

/** Days typed down the list. Answers with what went wrong, or nothing. */
export async function saveCashDaysAction(id: string, ym: string, days: number | null): Promise<{ error: string | null }> {
  const { admin, by } = await guard();
  const e = await personOf(admin, id);
  if (!e || !payMonths().includes(ym)) return { error: "Reload the page." };
  return { error: await saveMonth(admin, e, ym, { days: days == null ? null : Math.round(Number(days) * 100) / 100 }, by) };
}

/** Salary or an advance, in cash, out of the Office account. */
export async function payEmployeeAction(formData: FormData): Promise<void> {
  const { profile, admin, by, boss } = await guard();
  const go = (t: string): never => goBack(formData, t);
  const e = await personOf(admin, txt(formData, "employee_id"));
  if (!e) return go("Not saved: this employee is no longer here");
  const salary = txt(formData, "kind") === "salary";
  const ym = txt(formData, "month");
  const amount = num(formData, "amount");
  const note = txt(formData, "note").slice(0, 200);
  if (amount < 0 || amount > 9_999_999) go("Not saved: check the amount");

  if (salary) {
    if (!payMonths().includes(ym)) go("Not saved: choose the month");
    const change = {
      ...(formData.has("days") ? { days: txt(formData, "days") === "" ? null : num(formData, "days") } : {}),
      ...(formData.has("advance_cut") ? { advance: num(formData, "advance_cut") } : {}),
    };
    if (Object.keys(change).length) {
      const wrong = await saveMonth(admin, e, ym, change, by);
      if (wrong) go(`Not saved: ${wrong}`);
    }
    if (amount === 0) go(Object.keys(change).length ? "Saved" : "Not saved: enter the amount");
    const m = (await loadPayInfo(admin, e.id))?.months.find((x) => x.month === ym);
    if (m && m.state === "open" && m.known && amount > m.left) go(`Not saved: only ${inr(Math.max(0, m.left))} is left of ${monthLabel(ym)} salary. Give the rest as an advance`);
  } else if (!(amount > 0)) go("Not saved: enter the amount");

  const what = salary ? `${monthLabel(ym)} salary` : "Advance";
  const { data, error } = await admin.rpc("ledger_cash_pay" as never, {
    p_employee: e.id, p_kind: salary ? "salary" : "advance", p_month: salary ? `${ym}-01` : null, p_amount: amount, p_note: note,
    p_ledger_note: [[e.name, e.organization].filter(Boolean).join(", "), what, note].filter(Boolean).join(" · "),
    p_by: by, p_pending: !boss, p_seen: num(formData, "seen"),
    p_gross: salary ? earnedSalary({ monthlySalary: e.monthlySalary, dailySalary: e.dailySalary, salaryType: e.salaryType, attendanceDays: null, absentDays: null, monthKey: `${ym}-01` }) : 0,
  } as never);
  if (error) go(`Not saved: ${error.message}`);
  void logAudit(profile.id, "ledger_cash_pay", "salary_cash_payment", String(data), { employee_id: e.id, kind: salary ? "salary" : "advance", month: salary ? ym : null, amount, pending: !boss });
  // No name and no amount: this goes through the address, and the browser
  // keeps every address in its history.
  go(!boss ? "Sent to the owner for approval" : salary ? "Salary payment saved" : "Advance saved");
}

/** Entered by mistake. The cash goes back to the Office account. */
export async function cancelCashPaymentAction(formData: FormData): Promise<void> {
  const { profile, admin, by, boss } = await guard();
  const go = (t: string): never => goBack(formData, t);
  if (!boss) go("Only the owner can cancel a payment");
  const entry = txt(formData, "entry");
  const reason = txt(formData, "reason").slice(0, 300);
  if (!reason) go("Not cancelled: write the reason");
  const { error } = await admin.rpc("ledger_cash_cancel" as never, { p_entry: entry, p_by: by, p_reason: reason } as never);
  if (error) go(`Not cancelled: ${error.message}`);
  void logAudit(profile.id, "ledger_cash_cancel", "personal_ledger", entry, { reason });
  go("Payment cancelled. The cash is back in the Office account");
}

/** More was paid than earned: what is above becomes an advance. */
export async function cashExtraAction(formData: FormData): Promise<void> {
  const { profile, admin, by } = await guard();
  const go = (t: string): never => goBack(formData, t);
  const { data, error } = await admin.rpc("ledger_cash_extra" as never, { p_row: txt(formData, "row"), p_by: by } as never);
  if (error) go(`Not changed: ${error.message}`);
  void logAudit(profile.id, "ledger_cash_extra", "salary_payment", txt(formData, "row"), { extra: Number(data) });
  go("Made an advance");
}

/* ── People paid only in cash ──────────────────────────────────────── */

const FIELDS: Array<[string, string]> = [
  ["name", "Name"], ["father_name", "Father / husband"], ["phone", "Phone"], ["organization", "Organization"], ["designation", "Designation"],
  ["salary_type", "Salary type"], ["monthly_salary", "Monthly salary"], ["daily_salary", "Daily salary"],
];

/** Seven things, no more. Somebody the office pays by bank is changed in
 *  Employees: this form does not know their PF or their account. */
export async function saveCashEmployeeAction(formData: FormData): Promise<void> {
  const { profile, admin, by } = await guard();
  const go = (t: string): never => goBack(formData, t);
  const id = txt(formData, "id");
  const name = txt(formData, "name").replace(/\s+/g, " ");
  const daily = txt(formData, "salary_type") === "variable";
  const pay = num(formData, "salary");
  if (!name) go("Not saved: enter the name");
  if (!(pay > 0)) go("Not saved: enter the salary");
  const row: Record<string, unknown> = {
    name, father_name: txt(formData, "father_name") || null, phone: txt(formData, "phone") || null,
    organization: txt(formData, "organization") || null, designation: txt(formData, "designation") || null,
    salary_type: daily ? "variable" : "fixed", ...(daily ? { daily_salary: pay } : { monthly_salary: pay }),
  };
  if (id) {
    const { data: was } = await admin.from("salary_employees").select("*").eq("id", id).eq("cash_only", true).maybeSingle();
    if (!was) go("Not saved: this person is changed in Employees");
    const { error } = await admin.from("salary_employees").update({ ...row, updated_at: new Date().toISOString() } as never).eq("id", id).eq("cash_only", true);
    if (error) go(`Not saved: ${error.message}`);
    const show = (v: unknown) => (v == null ? "" : String(v));
    const changes = FIELDS.filter(([k]) => k in row && show((was as Record<string, unknown>)[k]) !== show(row[k])).map(([k, label]) => ({ field: label, from: show((was as Record<string, unknown>)[k]), to: show(row[k]) }));
    void logAudit(profile.id, "ledger_employee_updated", "salary_employee", id, { name, changes });
    go("Saved");
  }
  const { data, error } = await admin.from("salary_employees").insert({
    ...row, cash_only: true, pf_enabled: false, esi_enabled: false, tds_enabled: false, created_by: by,
    // So the bank file has a name for them if they are ever paid by bank too.
    beneficiary_name: name.toUpperCase().replace(/[^A-Z0-9 .]/g, " ").replace(/\s+/g, " ").trim().slice(0, 20) || null,
  } as never).select("id").single();
  if (error) go(`Not added: ${error.message}`);
  void logAudit(profile.id, "ledger_employee_added", "salary_employee", (data as unknown as { id: string }).id, { name, added: true });
  go("Employee added");
}

export async function toggleCashEmployeeAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, t);
  const id = txt(formData, "id");
  const active = txt(formData, "active") === "1";
  const { data, error } = await admin.from("salary_employees").update({ is_active: active, updated_at: new Date().toISOString() } as never).eq("id", id).eq("cash_only", true).select("id");
  if (error || (data ?? []).length === 0) go(`Could not change it${error ? `: ${error.message}` : ""}`);
  void logAudit(profile.id, active ? "ledger_employee_activated" : "ledger_employee_deactivated", "salary_employee", id, {});
  go(active ? "Active again" : "Made inactive");
}

/** From now on the office sees them in Employees and can pay them by bank.
 *  One way: once they have bank salaries, hiding them would hide those. */
export async function addToEmployeesAction(formData: FormData): Promise<void> {
  const { profile, admin, boss } = await guard();
  const go = (t: string): never => goBack(formData, t);
  if (!boss) go("Only the owner can add somebody to Employees");
  const id = txt(formData, "id");
  const { data, error } = await admin.from("salary_employees").update({ cash_only: false, updated_at: new Date().toISOString() } as never).eq("id", id).eq("cash_only", true).select("name");
  if (error || (data ?? []).length === 0) go(`Could not add them${error ? `: ${error.message}` : ""}`);
  void logAudit(profile.id, "ledger_employee_to_bank", "salary_employee", id, {});
  go("Now in Employees too. Add the bank details there");
}

export async function deleteCashEmployeeAction(formData: FormData): Promise<void> {
  const { profile, admin, boss } = await guard();
  const go = (t: string): never => goBack(formData, t);
  if (!boss) go("Only the owner can delete an employee");
  const id = txt(formData, "id");
  const { count, error: cErr } = await admin.from("salary_cash_payments").select("id", { count: "exact", head: true }).eq("employee_id", id);
  if (cErr || (count ?? 0) > 0) go("Not deleted: this person was paid, and deleting them would delete that record. Use Deactivate instead");
  const { data, error } = await admin.from("salary_employees").delete().eq("id", id).eq("cash_only", true).select("name");
  if (error || (data ?? []).length === 0) go(`Could not delete${error ? `: ${error.message}` : ""}`);
  void logAudit(profile.id, "ledger_employee_deleted", "salary_employee", id, { name: (data as unknown as Array<{ name: string }>)[0].name });
  formData.delete("return_person");
  go("Employee deleted");
}
