"use server";

/**
 * Salary / PF department — server actions (mig 189, Daksh Jul 2026).
 *
 * A completely SEPARATE department: employee master (bank + PF details),
 * monthly salary runs (draft → paid), and the PF record that falls out of the
 * paid rows. Touches ONLY the salary_* tables — nothing else.
 *
 * Flow mirrors Finance's bank-excel habit:
 *   1. add employees once (bank a/c + IFSC + 20-char HDFC beneficiary name);
 *   2. "Prepare month" → one draft row per active employee
 *      (gross = monthly salary, PF = gross × pf% when enabled, net = gross − PF);
 *   3. adjust rows if needed → download the HDFC bulk-payment sheet
 *      (/api/salary/hdfc-export) → pay from the bank → "Mark month paid".
 *
 * Every action redirects back to the SAME working month + tab (return_month /
 * return_tab hidden fields) so preparing/paying a past month never snaps the
 * page back to the current month (review finding — double-prepare hazard).
 */

import { redirect, RedirectType } from "next/navigation";
import { revalidatePath } from "next/cache";
import ExcelJS from "exceljs";
import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { advanceDue, advanceOpenTo, canUseSalary, computePf, computeEsi, computeTds, daysInSalaryMonth, earnedSalary, NO_ADVANCE, payFigures } from "@/lib/salary-permissions";
import { logAudit } from "@/lib/audit";
import { cancelAdvanceUntil, loadAdvanceStandings, mapEmployee, PHOTO_BUCKET } from "./_data";
import { inr, todayIst } from "./salary-format";
import type { SavedDays } from "./salary-types";

function txt(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}
function num(fd: FormData, key: string): number {
  const n = Number(txt(fd, key).replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

// ── Employee change timeline (owner/dev) — audit_logs entries carry a diff of
// the tracked fields so the history reads "Monthly salary 30,000 → 35,000". ──
const TRACKED_FIELDS: Array<{ key: string; label: string }> = [
  { key: "name", label: "Name" },
  { key: "monthly_salary", label: "Monthly salary" }, { key: "daily_salary", label: "Daily salary" },
  { key: "salary_type", label: "Salary type" }, { key: "min_wage_rate", label: "Min wage rate" },
  { key: "designation", label: "Designation" }, { key: "organization", label: "Organization" },
  { key: "pf_enabled", label: "PF" }, { key: "pf_percent", label: "PF %" },
  { key: "esi_enabled", label: "ESI" }, { key: "esi_percent", label: "ESI %" },
  { key: "tds_enabled", label: "TDS" }, { key: "tds_percent", label: "TDS %" },
  { key: "bank_name", label: "Bank" }, { key: "account_number", label: "Account no." }, { key: "ifsc", label: "IFSC" },
  { key: "beneficiary_name", label: "Beneficiary" }, { key: "phone", label: "Phone" },
  { key: "uan", label: "UAN" }, { key: "esi_number", label: "ESI no." }, { key: "aadhaar", label: "Aadhaar" },
  { key: "father_name", label: "Father / husband" }, { key: "joined_on", label: "Joined on" },
  { key: "blood_group", label: "Blood group" }, { key: "emergency_phone", label: "Emergency phone" },
];
const NUMERIC_FIELDS = new Set(["monthly_salary", "daily_salary", "min_wage_rate", "pf_percent", "esi_percent", "tds_percent"]);
function normField(key: string, v: unknown): string {
  if (v == null) return "";
  if (typeof v === "boolean") return v ? "yes" : "no";
  const s = String(v).trim();
  if (NUMERIC_FIELDS.has(key)) { const n = Number(s); return Number.isFinite(n) && s !== "" ? String(n) : s; }
  return s;
}
/** Fields that changed between an existing employee row and the proposed values.
 *  Only keys present in `proposed` are compared (disabled inputs aren't submitted). */
function diffEmployee(before: Record<string, unknown>, proposed: Record<string, unknown>): Array<{ field: string; from: string; to: string }> {
  const out: Array<{ field: string; from: string; to: string }> = [];
  for (const { key, label } of TRACKED_FIELDS) {
    if (!(key in proposed)) continue;
    const from = normField(key, before[key]);
    const to = normField(key, proposed[key]);
    if (from !== to) out.push({ field: label, from, to });
  }
  return out;
}

/** First-of-month key ("2026-07-01") from a month input ("2026-07"). */
function monthKey(raw: string): string | null {
  const m = raw.match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-01` : null;
}

/** Redirect back to the right Employees-dept PAGE keeping the working month. */
function goBack(fd: FormData, fallbackPage: "employees" | "pay", toast: string, step = false): never {
  // Saved from a person's own page: back to that person.
  const person = txt(fd, "return_employee");
  const ym = txt(fd, "return_month");
  if (/^[0-9a-f-]{36}$/i.test(person)) {
    revalidatePath(`/salary/employee/${person}`);
    // …which still knows the batch it was opened from.
    const from = new URLSearchParams();
    if (/^\d{4}-\d{2}$/.test(ym)) from.set("month", ym);
    if (/^[0-9a-f-]{36}$/i.test(txt(fd, "return_batch"))) from.set("batch", txt(fd, "return_batch"));
    from.set("toast", toast);
    redirect(`/salary/employee/${person}?${from}`, RedirectType.replace);
  }
  const page = (txt(fd, "return_page") || fallbackPage) === "pay" ? "pay" : "employees";
  const base = page === "pay" ? "/salary/pay" : "/salary";
  const q = new URLSearchParams();
  if (page === "pay" && /^\d{4}-\d{2}$/.test(ym)) q.set("month", ym);
  // …and saving a row must stay inside the batch it belongs to.
  const batch = txt(fd, "return_batch");
  if (page === "pay" && /^[0-9a-f-]{36}$/i.test(batch)) q.set("batch", batch);
  // Saving a man in Unit 2 must land back in Unit 2, on the same job.
  if (page === "employees") {
    for (const k of ["unit", "desig"] as const) {
      const v = txt(fd, `return_${k}`).slice(0, 120);
      if (v) q.set(k, v);
    }
  }
  q.set("toast", toast);
  // replace: it returns to where the person already is, and a pushed copy
  // made Back do nothing once per save. `step` is for the one action that
  // does move them on — a new batch opens.
  redirect(`${base}?${q.toString()}`, step ? RedirectType.push : RedirectType.replace);
}

const BATCH_MOVED = "This batch changed after you opened it. Nothing was done. Check it and try again";

async function guard() {
  const { profile } = await requireAuth();
  if (!canUseSalary(profile)) redirect("/");
  return { profile, admin: createAdminSupabaseClient() };
}

/**
 * Why nothing in this batch may be changed now, in words, or null.
 *
 * From the moment it is sent for approval the figures are the ones the
 * owner is looking at, and after that the ones that go to the bank. That
 * holds for the owner too: they send it back first, so a figure is never
 * changed on a batch somebody believes is final.
 */
async function batchLock(admin: ReturnType<typeof createAdminSupabaseClient>, batchId: string | null): Promise<string | null> {
  if (!batchId) return null;
  const { data } = await admin.from("salary_batches").select("hdfc_generated_at, status, sent_at, approved_at").eq("id", batchId).maybeSingle();
  const b = data as { hdfc_generated_at: string | null; status: string; sent_at: string | null; approved_at: string | null } | null;
  if (!b || b.status !== "draft") return null;
  if (b.hdfc_generated_at) return "The bank file is already downloaded, so nothing can be changed. The owner can take the batch back first";
  if (b.approved_at) return "The owner has approved this batch, so nothing can be changed. The owner can send it back first";
  if (b.sent_at) return "This batch is with the owner for approval, so nothing can be changed. The owner can send it back first";
  return null;
}

/**
 * The batch this person waits to be paid in, once it was sent for approval.
 *
 * The bank file reads the account number on the day it is downloaded, not
 * from the batch. So a locked batch could still pay another account, and
 * removing the person would take their row out of an approved total.
 */
async function sentBatchOf(admin: ReturnType<typeof createAdminSupabaseClient>, employeeId: string): Promise<{ label: string; filed: boolean } | null> {
  const { data: rows, error } = await admin.from("salary_payments").select("batch_id").eq("employee_id", employeeId).eq("status", "draft").not("batch_id", "is", null);
  const ids = ((rows ?? []) as Array<{ batch_id: string }>).map((r) => r.batch_id);
  if (error) throw new Error(error.message);
  if (ids.length === 0) return null;
  const { data, error: bErr } = await admin.from("salary_batches").select("label, hdfc_generated_at").in("id", ids).not("sent_at", "is", null);
  if (bErr) throw new Error(bErr.message);
  const list = (data ?? []) as Array<{ label: string; hdfc_generated_at: string | null }>;
  // One without a file yet comes first: that one can still go wrong.
  const b = list.find((x) => !x.hdfc_generated_at) ?? list[0];
  return b ? { label: b.label, filed: !!b.hdfc_generated_at } : null;
}

/** The stand-in account of a test copy has no real id. */
const uuidOrNull = (id: string) => (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id : null);
const isBoss = (p: { role: string }) => p.role === "owner" || p.role === "developer";

// ── Employee master ─────────────────────────────────────────────────

export async function upsertSalaryEmployeeAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "employees", t);
  const id = txt(formData, "id");
  const name = txt(formData, "name");
  if (!name) go("Employee name is required");

  // HDFC sheet rule: ≤20 chars, A–Z 0–9 space period only.
  const beneficiary = (txt(formData, "beneficiary_name") || name)
    .toUpperCase().replace(/[^A-Z0-9 .]/g, " ").replace(/\s+/g, " ").trim().slice(0, 20);

  // PF % — blank means "default 12", but an explicit 0 is honoured (never
  // falsy-coerced back to 12; review finding).
  const pfPctRaw = txt(formData, "pf_percent");
  const pfPercent = pfPctRaw === "" ? 12 : num(formData, "pf_percent");

  // Salary type is an EXPLICIT per-employee toggle (fixed / by attendance) —
  // any designation can be either (Daksh, Jul 2026).
  const designation = txt(formData, "designation") || null;
  const salaryType = txt(formData, "salary_type") === "variable" ? "variable" : "fixed";
  // Fixed employees enter a monthly salary; by-attendance employees enter a
  // daily rate (mig 194). Store the one that applies; keep the other column so
  // toggling type back doesn't lose the prior figure. Only overwrite a column
  // when its field is actually submitted.
  const row: Record<string, unknown> = {
    name,
    organization: txt(formData, "organization") || null,
    designation,
    father_name: txt(formData, "father_name") || null,
    phone: txt(formData, "phone") || null,
    aadhaar: txt(formData, "aadhaar").replace(/\D/g, "").slice(0, 12) || null,
    bank_name: txt(formData, "bank_name") || null,
    account_number: txt(formData, "account_number").replace(/\s+/g, "") || null,
    ifsc: txt(formData, "ifsc").toUpperCase().replace(/\s+/g, "") || null,
    beneficiary_name: beneficiary || null,
    salary_type: salaryType,
    pf_enabled: txt(formData, "pf_enabled") === "1",
    joined_on: txt(formData, "joined_on") || null,
    notes: txt(formData, "notes") || null,
    blood_group: txt(formData, "blood_group").toUpperCase().slice(0, 6) || null,
    emergency_phone: txt(formData, "emergency_phone").slice(0, 20) || null,
  };
  // UAN / PF% inputs are disabled (thus NOT submitted) while "PF applicable"
  // is unchecked — only overwrite them when actually present, so unticking PF
  // never wipes a stored UAN (review finding). Same presence-guard for ESI.
  if (formData.has("uan")) row.uan = txt(formData, "uan") || null;
  if (formData.has("pf_percent")) row.pf_percent = pfPercent;
  // Monthly / daily salary — presence-guarded so switching type keeps the
  // other figure; the visible field submits the one that applies.
  if (formData.has("monthly_salary")) row.monthly_salary = num(formData, "monthly_salary");
  if (formData.has("daily_salary")) row.daily_salary = txt(formData, "daily_salary") ? num(formData, "daily_salary") : null;
  // ESI (mig 193): enabled flag + ESI number + employee-share % (default 0.75).
  row.esi_enabled = txt(formData, "esi_enabled") === "1";
  if (formData.has("esi_number")) row.esi_number = txt(formData, "esi_number") || null;
  if (formData.has("esi_percent")) {
    const esiPctRaw = txt(formData, "esi_percent");
    row.esi_percent = esiPctRaw === "" ? 0.75 : num(formData, "esi_percent");
  }
  // TDS (mig 196): enabled flag + employee-share % (default 10). Default OFF.
  row.tds_enabled = txt(formData, "tds_enabled") === "1";
  if (formData.has("tds_percent")) {
    const tdsPctRaw = txt(formData, "tds_percent");
    row.tds_percent = tdsPctRaw === "" ? 10 : num(formData, "tds_percent");
  }

  // Minimum wage rate (mig 197) — reference figure for the register.
  if (formData.has("min_wage_rate")) row.min_wage_rate = txt(formData, "min_wage_rate") === "" ? null : num(formData, "min_wage_rate");

  if (id) {
    // Snapshot before the write so the timeline can log what changed.
    const { data: before } = await admin.from("salary_employees").select("*").eq("id", id).maybeSingle();
    const was = before as { account_number: string | null; ifsc: string | null } | null;
    if (was && ((was.account_number ?? "") !== (row.account_number ?? "") || (was.ifsc ?? "") !== (row.ifsc ?? ""))) {
      const sent = await sentBatchOf(admin, id);
      if (sent && !sent.filed) go(`Not saved: ${name} is in ${sent.label}, which was sent for approval, so the bank account cannot be changed. The owner can send the batch back first`);
    }
    const { error } = await admin.from("salary_employees").update({ ...row, updated_at: new Date().toISOString() } as never).eq("id", id).eq("cash_only", false);
    if (error) go(`Could not save: ${error.message}`);
    const changes = before ? diffEmployee(before as Record<string, unknown>, row) : [];
    void logAudit(profile.id, "salary_employee_updated", "salary_employee", id, { name, changes });
  } else {
    const { data: ins, error } = await admin.from("salary_employees").insert({ ...row, created_by: profile.id } as never).select("id").single();
    if (error) go(`Could not add: ${error.message}`);
    const savedId = (ins as { id: string } | null)?.id ?? "";
    // Key the "added" event by the new employee id so the timeline finds it.
    void logAudit(profile.id, "salary_employee_added", "salary_employee", savedId || name, { name, added: true });
  }
  revalidatePath("/salary");
  const payRow = txt(formData, "pay_row");
  if (id && payRow && !(await refigurePay(admin, profile.id, payRow, id))) {
    go("Employee saved, but their pay in this batch was not worked out again. Press Edit on their row and save it.");
  }
  go(id ? "Employee updated" : "Employee added");
}

/**
 * One draft row's pay, worked out again from the employee as they are now.
 *
 * A row keeps the amounts from the day it was made, so a salary added
 * later left it at 0. Only for the row whose batch the person was opened
 * from: a rise entered in January must not reach into a December batch
 * nobody has closed yet, which is why the Employees page never asks.
 */
async function refigurePay(admin: ReturnType<typeof createAdminSupabaseClient>, by: string, rowId: string, employeeId: string): Promise<boolean> {
  const { data } = await admin.from("salary_payments")
    .select("id, batch_id, month, status, attendance_days, absent_days, net, ot_amount, advance, other_deduction, addition, cash_paid, salary_employees(*)")
    .eq("id", rowId).eq("employee_id", employeeId).maybeSingle();
  const r = data as unknown as (PayBasis & { batch_id: string | null; status: string; attendance_days: number | null; net: number }) | null;
  if (!r) return false;
  // Paid, or sent for approval: those amounts are what the owner sees.
  if (r.status !== "draft" || (await batchLock(admin, r.batch_id))) return true;
  const f = rowPay(r, r.attendance_days);
  const { data: done, error } = await admin.from("salary_payments")
    .update({ gross: f.gross, pf_amount: f.pfAmount, esi_amount: f.esiAmount, tds_amount: f.tdsAmount, net: f.net } as never)
    .eq("id", rowId).eq("status", "draft").select("id");
  if (error || (done ?? []).length !== 1) return false;
  if (f.net !== Number(r.net)) void logAudit(by, "salary_payment_updated", "salary_payment", rowId, { gross: f.gross, pf: f.pfAmount, net: f.net, was: Number(r.net) });
  return true;
}

type PayBasis = { month: string; absent_days: number | null; ot_amount: unknown; advance: unknown; other_deduction: unknown; addition: unknown; cash_paid: unknown; salary_employees: Record<string, unknown> | null };
/** A stored row's pay for these days worked, keeping its absent days, its
 *  overtime, advance, cash already paid and the rest. */
function rowPay(r: PayBasis, days: number | null) {
  const n = (v: unknown) => Number(v) || 0;
  return payFigures(
    mapEmployee(r.salary_employees ?? {}), days == null ? null : Number(days),
    { absentDays: r.absent_days == null ? null : n(r.absent_days), otAmount: n(r.ot_amount), advance: n(r.advance), otherDeduction: n(r.other_deduction), addition: n(r.addition), cashPaid: n(r.cash_paid) },
    String(r.month),
  );
}

/** Active ⇄ inactive (inactive employees are skipped by Prepare month). */
export async function toggleSalaryEmployeeAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "employees", t);
  const id = txt(formData, "id");
  const active = txt(formData, "active") === "1";
  if (!id) go("Missing employee");
  const { error } = await admin.from("salary_employees").update({ is_active: active, updated_at: new Date().toISOString() } as never).eq("id", id).eq("cash_only", false);
  if (error) go(`Could not update: ${error.message}`);
  void logAudit(profile.id, active ? "salary_employee_activated" : "salary_employee_deactivated", "salary_employee", id, {});
  revalidatePath("/salary");
  go(active ? "Employee re-activated" : "Employee deactivated");
}

/** Hard delete — owner/developer only; cascades the employee's payment rows. */
export async function deleteSalaryEmployeeAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "employees", t);
  if (!isBoss(profile)) go("Only the owner can delete an employee");
  const id = txt(formData, "id");
  if (!id) go("Missing employee");
  const [advances, { data: was }, cash] = await Promise.all([
    loadAdvanceStandings(admin, id),
    admin.from("salary_employees").select("photo_path").eq("id", id).eq("cash_only", false).maybeSingle(),
    admin.from("salary_cash_payments").select("id", { count: "exact", head: true }).eq("employee_id", id),
  ]);
  if (!was) go("Missing employee");
  // The database refuses this too: what was handed to somebody in cash is
  // written down nowhere else.
  if (cash.error || (cash.count ?? 0) > 0) go("Not deleted: cash was paid to this person, and deleting them would delete that record. Use Deactivate instead");
  // Deleting him would delete the record that he owes it.
  const due = advanceDue(advances.get(id) ?? NO_ADVANCE);
  if (due > 0) go(`Not deleted: an advance of ${inr(due)} is still to be cut. Use Deactivate, or cancel the advance first`);
  const sent = await sentBatchOf(admin, id);
  if (sent) go(`Not deleted: this person is in ${sent.label}, which was sent for approval. Send the batch back, or finish paying it first`);
  const { error } = await admin.from("salary_employees").delete().eq("id", id);
  if (error) go(`Could not delete: ${error.message}`);
  const photo = (was as { photo_path: string | null } | null)?.photo_path;
  if (photo) await admin.storage.from(PHOTO_BUCKET).remove([photo]).catch(() => {});
  // Audit AFTER the delete succeeds — never record a deletion that didn't happen.
  void logAudit(profile.id, "salary_employee_deleted", "salary_employee", id, {});
  revalidatePath("/salary");
  // A refusal goes back to the person's page. Once deleted, there is none.
  formData.delete("return_employee");
  go("Employee deleted (with their salary rows)");
}

// ── Advances and the photo, from a person's own page (mig 258) ──────

/** Money handed over before payday. A record only: it pays nobody. */
export async function giveAdvanceAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "employees", t);
  const employeeId = txt(formData, "return_employee");
  const amount = num(formData, "amount");
  const givenOn = txt(formData, "given_on");
  if (!(amount > 0)) go("Not saved: enter the amount");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(givenOn) || givenOn > todayIst()) go("Not saved: check the date");
  const { data, error } = await admin.from("salary_advances").insert({
    employee_id: employeeId, amount, given_on: givenOn, method: txt(formData, "method") === "bank" ? "bank" : "cash",
    note: txt(formData, "note").slice(0, 300) || null, created_by: profile.id,
  } as never).select("id").single();
  if (error) go(`Could not save: ${error.message}`);
  void logAudit(profile.id, "salary_advance_given", "salary_advance", (data as unknown as { id: string }).id, { employee_id: employeeId, amount, given_on: givenOn });
  go(`Advance of ${inr(amount)} added`);
}

/** Entered by mistake. The line stays on the timeline, crossed out. */
export async function cancelAdvanceAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "employees", t);
  const id = txt(formData, "id");
  const reason = txt(formData, "reason").slice(0, 300);
  if (!reason) go("Not cancelled: write the reason");
  const { data } = await admin.from("salary_advances").select("employee_id, amount, created_at, salary_cash_payments(id)").eq("id", id).is("cancelled_at", null).maybeSingle();
  const a = data as unknown as { employee_id: string; amount: number; created_at: string; salary_cash_payments: unknown[] } | null;
  if (!a) return go("That advance is already cancelled");
  // The cash for it left an account, and has to go back there with it.
  if (a.salary_cash_payments.length > 0) go("Not cancelled: this advance was not entered here. Ask the owner");
  if (!cancelAdvanceUntil(a.created_at, isBoss(profile))) {
    go("Not cancelled: more than 5 minutes have passed. Only the owner can cancel it now");
  }
  const st = (await loadAdvanceStandings(admin, a.employee_id)).get(a.employee_id) ?? NO_ADVANCE;
  if (st.given - Number(a.amount) < st.cut + st.planned) go("Not cancelled: part of it is already cut from their salary");
  const { data: done, error } = await admin.from("salary_advances")
    .update({ cancelled_at: new Date().toISOString(), cancelled_by: profile.id, cancel_reason: reason } as never)
    .eq("id", id).is("cancelled_at", null).select("id");
  if (error) go(`Could not cancel: ${error.message}`);
  if ((done ?? []).length === 0) go("That advance is already cancelled");
  void logAudit(profile.id, "salary_advance_cancelled", "salary_advance", id, { employee_id: a.employee_id, amount: Number(a.amount), reason });
  go(`Advance of ${inr(Number(a.amount))} cancelled`);
}

/** The photo as the browser cut it: a small JPEG, already in card shape. */
export async function saveEmployeePhotoAction(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const { profile } = await requireAuth();
  if (!canUseSalary(profile)) return { ok: false, error: "Not allowed." };
  const id = txt(formData, "id");
  const file = formData.get("photo");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !(file instanceof File) || file.size === 0 || file.size > 2 * 1024 * 1024) return { ok: false, error: "The photo did not arrive. Try again." };
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return { ok: false, error: "That is not a photo." };
  const admin = createAdminSupabaseClient();
  const { data: was } = await admin.from("salary_employees").select("photo_path").eq("id", id).maybeSingle();
  if (!was) return { ok: false, error: "This employee is no longer here." };
  // A new name each time, or the browser goes on showing the old face.
  const path = `${id}/${crypto.randomUUID()}.jpg`;
  const up = await admin.storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType: "image/jpeg" });
  if (up.error) return { ok: false, error: up.error.message };
  const { error } = await admin.from("salary_employees").update({ photo_path: path } as never).eq("id", id);
  if (error) return { ok: false, error: error.message };
  const old = (was as { photo_path: string | null }).photo_path;
  if (old) await admin.storage.from(PHOTO_BUCKET).remove([old]).catch(() => {});
  void logAudit(profile.id, "salary_employee_photo", "salary_employee", id, {});
  revalidatePath(`/salary/employee/${id}`);
  return { ok: true };
}

// ── Monthly run ─────────────────────────────────────────────────────

/** Prepare a salary BATCH for the month (mig 193): pick a scope — everyone /
 *  one organization / one designation / hand-picked employees — and one DRAFT
 *  row per matching active employee is created inside a new batch. Employees
 *  who already have a row this month (in any batch, or paid) are SKIPPED, so
 *  re-preparing can never duplicate a payment. */
export async function prepareSalaryBatchAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  const month = monthKey(txt(formData, "month"));
  if (!month) go("Pick a month first");

  const kind = txt(formData, "scope_kind");
  if (!["all", "organization", "designation", "employees"].includes(kind)) go("Pick who to prepare");
  let values: string[] = [];
  try {
    const parsed = JSON.parse(txt(formData, "scope_values") || "[]");
    values = Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
  } catch { values = []; }
  if (kind !== "all" && values.length === 0) go("Pick at least one option");

  const { data: emps, error: e1 } = await admin
    .from("salary_employees")
    .select("*")
    .eq("is_active", true)
    .eq("cash_only", false);
  if (e1) go(`Could not load employees: ${e1.message}`);
  const employees = ((emps ?? []) as Array<Record<string, unknown>>).map((e) => ({
    id: String(e.id),
    name: String(e.name ?? ""),
    organization: ((e.organization as string | null) ?? "").trim(),
    designation: ((e.designation as string | null) ?? "").trim(),
    monthlySalary: Number(e.monthly_salary) || 0,
    dailySalary: e.daily_salary == null ? null : Number(e.daily_salary),
    salaryType: (e.salary_type as string) === "variable" ? ("variable" as const) : ("fixed" as const),
    pfEnabled: !!e.pf_enabled,
    pfPercent: Number.isFinite(Number(e.pf_percent)) ? Number(e.pf_percent) : 12,
    esiEnabled: !!e.esi_enabled,
    esiPercent: Number.isFinite(Number(e.esi_percent)) ? Number(e.esi_percent) : 0.75,
    tdsEnabled: !!e.tds_enabled,
    tdsPercent: Number.isFinite(Number(e.tds_percent)) ? Number(e.tds_percent) : 10,
  }));
  if (employees.length === 0) go("No active employees yet — add them first");

  // Scope filter. "" in values matches employees with a blank org/designation.
  const want = new Set(values.map((v) => v.trim()));
  const scoped = employees.filter((e) => {
    if (kind === "all") return true;
    if (kind === "organization") return want.has(e.organization);
    if (kind === "designation") return want.has(e.designation);
    return want.has(e.id);
  });
  if (scoped.length === 0) go("No active employee matches that selection");

  // Skip anyone already in this month (any batch / already paid) — the
  // unique(employee, month) constraint is the hard backstop.
  const { data: existing } = await admin.from("salary_payments").select("employee_id").eq("month", month!);
  const have = new Set(((existing ?? []) as Array<{ employee_id: string }>).map((r) => r.employee_id));
  const fresh = scoped.filter((e) => !have.has(e.id));
  if (fresh.length === 0) go("Everyone in that selection is already in a batch (or paid) for this month");

  // Days typed on the cash side before this month was started (mig 261).
  // Only if they were typed once the month was over: 12 days on the 15th are
  // not the month. Of a fixed salary too, whose days present are asked there
  // and kept as the days absent.
  const lastDay = `${month!.slice(0, 8)}${daysInSalaryMonth(month!)}`;
  const { data: early, error: eErr } = await admin.from("salary_cash_days").select("employee_id, attendance_days, absent_days, saved_at").eq("month", month!);
  if (eErr) go(`Could not prepare: ${eErr.message}`);
  const typedDays = new Map(((early ?? []) as Array<{ employee_id: string; attendance_days: number | null; absent_days: number | null; saved_at: string }>).filter((d) => todayIst(new Date(d.saved_at).getTime()) >= lastDay).map((d) => [d.employee_id, {
    worked: d.attendance_days == null ? null : Number(d.attendance_days),
    absent: d.absent_days == null ? null : Number(d.absent_days),
  }] as const));

  // Create the batch first, then its rows.
  const label =
    txt(formData, "label") ||
    (kind === "all" ? "All employees"
      : kind === "employees" ? `Picked · ${fresh.length} employee${fresh.length === 1 ? "" : "s"}`
      : values.map((v) => v.trim() || "(none)").join(", "));
  const { data: batchRow, error: bErr } = await admin
    .from("salary_batches")
    .insert({ month: month!, label, scope: { kind, values }, created_by: profile.id } as never)
    .select("id")
    .maybeSingle();
  if (bErr || !batchRow) go(`Could not create the batch: ${bErr?.message ?? "run migration 193 first"}`);
  const batchId = (batchRow as { id: string }).id;

  const rows = fresh.map((e) => {
    // Fixed prefills the full monthly salary; a by-attendance employee starts
    // at 0 (attendance is null until recorded) — earnedSalary() encodes both.
    const worked = e.salaryType === "variable" ? typedDays.get(e.id)?.worked ?? null : null;
    const absent = e.salaryType === "variable" ? null : typedDays.get(e.id)?.absent ?? null;
    const gross = earnedSalary({ monthlySalary: e.monthlySalary, dailySalary: e.dailySalary, salaryType: e.salaryType, attendanceDays: worked, absentDays: absent, monthKey: month! });
    const pf = computePf(gross, e.pfPercent, e.pfEnabled);
    const esi = computeEsi(gross, e.esiPercent, e.esiEnabled);
    const tds = computeTds(gross, e.tdsPercent, e.tdsEnabled);
    return {
      employee_id: e.id, month: month!, batch_id: batchId, attendance_days: worked, absent_days: absent,
      gross, pf_amount: pf, esi_amount: esi, tds_amount: tds, ot_amount: 0, advance: 0, other_deduction: 0, addition: 0,
      // Less any cash already paid for the month: the database takes that off.
      net: Math.round((gross - pf - esi - tds) * 100) / 100, status: "draft", created_by: profile.id,
    };
  });
  const { error } = await admin.from("salary_payments").insert(rows as never);
  if (error) {
    // Clean up the empty batch so a failed prepare leaves nothing behind.
    await admin.from("salary_batches").delete().eq("id", batchId).then(() => undefined, () => undefined);
    go(`Could not prepare: ${error.message}`);
  }
  // On the row now, which is where they are changed from here on.
  const copied = rows.filter((r) => r.attendance_days != null || r.absent_days != null).map((r) => r.employee_id);
  if (copied.length) await admin.from("salary_cash_days").delete().eq("month", month!).in("employee_id", copied);
  const skipped = scoped.length - fresh.length;
  void logAudit(profile.id, "salary_batch_prepared", "salary_batch", batchId, { month: month!, kind, values, rows: rows.length, skipped });
  revalidatePath("/salary");
  formData.set("return_batch", batchId);
  goBack(formData, "pay", `${rows.length} employee${rows.length === 1 ? "" : "s"} added${skipped > 0 ? ` (${skipped} were already in a batch)` : ""}`, true);
}

/** Edit one DRAFT row's amounts — net recomputed server-side. The UPDATE
 *  itself carries .eq(status,'draft') so a row paid a moment ago in another
 *  tab can never be rewritten (review finding — check-then-act race). */
export async function updateSalaryPaymentAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  const id = txt(formData, "id");
  if (!id) go("Missing row");

  // Load the row's month + employee so gross/PF are recomputed AUTHORITATIVELY
  // here (the accountant only enters attendance + OT/advance/deduction/addition —
  // the earned base and PF are DERIVED, never typed).
  const { data: rowData, error: rErr } = await admin
    .from("salary_payments").select("month, batch_id, employee_id, advance, attendance_days, absent_days, cash_paid, salary_employees(*)").eq("id", id).maybeSingle();
  if (rErr) go(`Could not load the row: ${rErr.message}`);
  if (!rowData) go("Row not found");
  const r0 = rowData as unknown as { month: string; batch_id: string | null; employee_id: string; advance: number; attendance_days: number | null; absent_days: number | null; cash_paid: number; salary_employees: Record<string, unknown> | null };
  const lock = await batchLock(admin, r0.batch_id);
  if (lock) go(`Not changed. ${lock}`);

  // Days worked for daily pay, days absent for a fixed salary. Only the box
  // that belongs to how the person is paid NOW is read.
  const emp = mapEmployee(r0.salary_employees ?? {});
  const fixed = emp.salaryType === "fixed";
  const typed = (key: string, was: number | null) => (!formData.has(key) ? was : txt(formData, key) === "" ? null : num(formData, key));
  const attendance = fixed ? r0.attendance_days : typed("attendance_days", r0.attendance_days);
  const absent = fixed ? typed("absent_days", r0.absent_days) : null;
  const max = daysInSalaryMonth(r0.month);
  if ([attendance, absent].some((d) => d != null && !(d >= 0 && d <= max))) go(`Not saved: this month has ${max} days`);
  const otHoursRaw = txt(formData, "ot_hours");
  const ot = num(formData, "ot_amount");
  const advance = num(formData, "advance");
  const ded = num(formData, "other_deduction");
  const add = num(formData, "addition");

  const { gross, pfAmount: pf, esiAmount: esi, tdsAmount: tds, net } = payFigures(
    emp, attendance, { absentDays: absent, otAmount: ot, advance, otherDeduction: ded, addition: add, cashPaid: Number(r0.cash_paid) || 0 }, r0.month,
  );
  const wrong = await advanceProblem(admin, r0.employee_id, Number(r0.advance) || 0, advance, fixed || attendance != null ? net : null);
  if (wrong) go(`Not saved: ${wrong}`);

  const { data, error } = await admin.from("salary_payments")
    .update({
      gross, pf_amount: pf, esi_amount: esi, tds_amount: tds, ot_amount: ot, advance, other_deduction: ded, addition: add, net,
      attendance_days: attendance, absent_days: absent,
      ot_hours: otHoursRaw === "" ? null : num(formData, "ot_hours"),
      remarks: txt(formData, "remarks") || null,
      note: txt(formData, "note") || null,
    } as never)
    .eq("id", id).eq("status", "draft")
    .select("id");
  if (error) go(`Could not save: ${error.message}`);
  if ((data ?? []).length === 0) go("Already paid, so it can't be changed");
  void logAudit(profile.id, "salary_payment_updated", "salary_payment", id, { gross, pf, net });
  revalidatePath("/salary");
  go("Saved");
}

/** Why this much advance cannot be cut from this pay, in words, or null.
 *  `net` is what is left to pay after it, or null while days are missing. */
async function advanceProblem(admin: ReturnType<typeof createAdminSupabaseClient>, employeeId: string, was: number, want: number, net: number | null): Promise<string | null> {
  if (want < 0) return "the advance to cut can't be below zero";
  if (want === 0) return null;
  const open = advanceOpenTo((await loadAdvanceStandings(admin, employeeId)).get(employeeId) ?? NO_ADVANCE, was);
  if (open <= 0) return "no advance is recorded for this person. Add it on their page first";
  if (want > open) return `only ${inr(open)} of advance is left to cut`;
  if (net != null && net < 0) return "the cut is more than this month's pay";
  return null;
}

/** Cut all or part of a person's advance from one month's pay. 0 cuts none. */
export async function cutAdvanceAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  const id = txt(formData, "id");
  const want = num(formData, "advance");
  const { data } = await admin.from("salary_payments")
    .select("id, batch_id, employee_id, month, attendance_days, absent_days, ot_amount, advance, other_deduction, addition, cash_paid, salary_employees(*)")
    .eq("id", id).eq("status", "draft").maybeSingle();
  const r = data as unknown as (PayBasis & { batch_id: string | null; employee_id: string; attendance_days: number | null }) | null;
  if (!r) return go("Already paid or removed, so it can't be changed");
  const lock = await batchLock(admin, r.batch_id);
  if (lock) go(`Not changed. ${lock}`);
  const f = rowPay({ ...r, advance: want }, r.attendance_days);
  const known = r.salary_employees?.salary_type !== "variable" || r.attendance_days != null;
  const wrong = await advanceProblem(admin, r.employee_id, Number(r.advance) || 0, want, known ? f.net : null);
  if (wrong) go(`Not saved: ${wrong}`);
  const { data: done, error } = await admin.from("salary_payments")
    .update({ advance: want, gross: f.gross, pf_amount: f.pfAmount, esi_amount: f.esiAmount, tds_amount: f.tdsAmount, net: f.net } as never)
    .eq("id", id).eq("status", "draft").select("id");
  if (error) go(`Could not save: ${error.message}`);
  if ((done ?? []).length === 0) go("Already paid, so it can't be changed");
  void logAudit(profile.id, "salary_payment_updated", "salary_payment", id, { advance: want, was: Number(r.advance) || 0, net: f.net });
  revalidatePath("/salary");
  go(want ? `${inr(want)} of advance will be cut` : "No advance will be cut this month");
}

/**
 * Days worked, for as many people as were typed since the last save.
 * For a fixed salary the number is days ABSENT, and `absent` says so: the
 * screen and the database must agree which it is, or 26 days worked would
 * be saved as 26 days cut.
 *
 * Called by the table itself while somebody types down the list, so it
 * answers with figures instead of redirecting: a page reload per person
 * was 87 reloads a month. Amounts are worked out here from the person's
 * own settings, never taken from the browser, and a paid or bank-filed
 * row is refused exactly as it is in the edit box.
 */
export async function saveDaysAction(
  batchId: string,
  entries: Array<{ id: string; days: number | null; absent: boolean }>,
): Promise<{ ok: true; rows: SavedDays[] } | { ok: false; error: string; locked?: boolean }> {
  const { profile } = await requireAuth();
  if (!canUseSalary(profile)) return { ok: false, error: "Not allowed." };
  const want = new Map<string, { days: number | null; absent: boolean }>();
  for (const e of Array.isArray(entries) ? entries.slice(0, 500) : []) {
    const days = e.days == null ? null : Math.round(Number(e.days) * 100) / 100;
    // 62 is a typing guard ("265"), not a rule about how much a man may work.
    if (days != null && !(days >= 0 && days <= 62)) return { ok: false, error: "Check the number of days." };
    want.set(String(e.id), { days, absent: !!e.absent });
  }
  if (!batchId || want.size === 0) return { ok: false, error: "Nothing to save." };

  const admin = createAdminSupabaseClient();
  const [rowsRes, lock] = await Promise.all([
    admin.from("salary_payments")
      .select("id, month, attendance_days, absent_days, ot_amount, advance, other_deduction, addition, cash_paid, salary_employees(*)")
      .eq("batch_id", batchId).eq("status", "draft").in("id", [...want.keys()]),
    batchLock(admin, batchId),
  ]);
  if (lock) return { ok: false, error: lock, locked: true };
  if (rowsRes.error) return { ok: false, error: rowsRes.error.message };
  const rows = (rowsRes.data ?? []) as unknown as Array<PayBasis & { id: string; attendance_days: number | null }>;
  if (rows.length < want.size) return { ok: false, error: "Someone was paid or removed meanwhile. Reload the page." };
  if (rows.some((r) => want.get(String(r.id))!.absent !== (r.salary_employees?.salary_type !== "variable"))) {
    return { ok: false, error: "How this person is paid was changed. Reload the page." };
  }

  const out: SavedDays[] = [];
  for (let i = 0; i < rows.length; i += 20) {
    const done = await Promise.all(rows.slice(i, i + 20).map(async (r) => {
      const id = String(r.id);
      const { days, absent } = want.get(id)!;
      const f = absent ? rowPay({ ...r, absent_days: days }, r.attendance_days) : rowPay(r, days);
      const { data, error } = await admin.from("salary_payments")
        .update({ ...(absent ? { absent_days: days } : { attendance_days: days }), gross: f.gross, pf_amount: f.pfAmount, esi_amount: f.esiAmount, tds_amount: f.tdsAmount, net: f.net } as never)
        .eq("id", id).eq("status", "draft").select("id, net");
      // The database's own figure: it knows of cash paid a second ago.
      const saved = (data ?? [])[0] as { net: number } | undefined;
      return !error && saved ? { id, days, ...f, net: Number(saved.net) } : null;
    }));
    for (const d of done) if (d) out.push(d);
  }
  if (out.length) void logAudit(profile.id, "salary_days_saved", "salary_batch", batchId, { rows: out.map((r) => ({ id: r.id, [want.get(r.id)!.absent ? "absent" : "days"]: r.days, net: r.net })) });
  if (out.length < rows.length) return { ok: false, error: "Some days did not save. Try again." };
  return { ok: true, rows: out };
}

/** More cash was handed over than the month came to, as happens when a daily
 *  man is paid before his days are in. What is above the pay becomes an
 *  advance, to be cut from a later salary. */
export async function extraToAdvanceAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  const id = txt(formData, "id");
  const { data: r0 } = await admin.from("salary_payments").select("batch_id, employee_id").eq("id", id).eq("cash_row", false).maybeSingle();
  const row = r0 as { batch_id: string | null; employee_id: string } | null;
  if (!row) return go("Not changed: this person is no longer in the batch");
  const lock = await batchLock(admin, row.batch_id);
  if (lock) go(`Not changed. ${lock}`);
  const { data, error } = await admin.rpc("ledger_cash_extra" as never, { p_row: id, p_by: uuidOrNull(profile.id) } as never);
  if (error) go(`Not changed: ${error.message}`);
  void logAudit(profile.id, "ledger_cash_extra", "salary_payment", id, { employee_id: row.employee_id, extra: Number(data) });
  revalidatePath("/salary");
  go(`${inr(Number(data))} is now an advance`);
}

/** Remove one DRAFT row (employee skipped this month) — same atomic guard. */
export async function removeSalaryPaymentAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  const id = txt(formData, "id");
  if (!id) go("Missing row");
  const { data: r0 } = await admin.from("salary_payments").select("batch_id").eq("id", id).maybeSingle();
  const lock = await batchLock(admin, (r0 as { batch_id: string | null } | null)?.batch_id ?? null);
  if (lock) go(`Not changed. ${lock}`);
  const { data, error } = await admin.from("salary_payments")
    .delete()
    .eq("id", id).eq("status", "draft")
    .select("id");
  if (error) go(`Could not remove: ${error.message}`);
  if ((data ?? []).length === 0) go("Already paid, so this person can't be removed");
  void logAudit(profile.id, "salary_payment_removed", "salary_payment", id, {});
  // If that was the batch's LAST row, delete the now-empty batch so it doesn't
  // linger as a "0 employees" card (Daksh). Paid rows can't be removed, so a
  // batch with any paid row never reaches 0 — only fully-emptied drafts drop.
  const emptiedBatch = (r0 as { batch_id: string | null } | null)?.batch_id ?? null;
  if (emptiedBatch) {
    const { count } = await admin.from("salary_payments").select("id", { count: "exact", head: true }).eq("batch_id", emptiedBatch);
    if ((count ?? 0) === 0) {
      await admin.from("salary_batches").delete().eq("id", emptiedBatch);
      void logAudit(profile.id, "salary_batch_removed_empty", "salary_batch", emptiedBatch, {});
    }
  }
  revalidatePath("/salary");
  go("Removed from this month");
}

/** Drop an ENTIRE batch — delete all its draft rows AND the batch itself, so the
 *  whole thing goes at once (vs. removing employees one-by-one). Refuses if any
 *  row is already PAID. Once it is sent for approval, only the owner may. */
export async function dropSalaryBatchAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  const batchId = txt(formData, "batch_id");
  if (!batchId) go("Missing batch");
  const { data: batch } = await admin.from("salary_batches").select("id, label, month, status, hdfc_generated_at, sent_at").eq("id", batchId).maybeSingle();
  if (!batch) go("This batch is already deleted");
  const b = batch as { label: string; month: string; status: string; hdfc_generated_at: string | null; sent_at: string | null };
  if (b.status === "paid") go("This batch is already paid, so it can't be deleted");
  if ((b.sent_at || b.hdfc_generated_at) && !isBoss(profile)) go("Only the owner can delete this batch now. It was sent for approval");
  // Asked from a screen that did not know about the bank file: they were
  // never asked whether it went to HDFC.
  if ((b.hdfc_generated_at ?? "") !== txt(formData, "filed_at")) go(BATCH_MOVED);
  const { count: paidCount } = await admin.from("salary_payments").select("id", { count: "exact", head: true }).eq("batch_id", batchId).eq("status", "paid");
  if ((paidCount ?? 0) > 0) go("Some people in this batch are already paid, so it can't be deleted");
  const { data: gone, error: delRows } = await admin.from("salary_payments").delete().eq("batch_id", batchId).eq("status", "draft").select("employee_id, attendance_days, net");
  if (delRows) go(`Could not delete the batch: ${delRows.message}`);
  await admin.from("salary_batches").delete().eq("id", batchId);
  // Who was to get what. If the file turns out to have been uploaded after
  // all, this is the only place left that says so.
  void logAudit(profile.id, "salary_batch_dropped", "salary_batch", batchId, { label: b.label, month: b.month, filed_at: b.hdfc_generated_at, rows: gone ?? [] });
  revalidatePath("/salary");
  go("Batch deleted");
}

/**
 * The accountant says the batch is ready (mig 259). From here it is locked.
 *
 * Locked FIRST and checked after: checked first, a number saved from
 * another tab in between would reach the owner without being looked at.
 * If something is missing the lock is taken off again.
 *
 * `total` is what the confirm box showed. If the batch no longer comes to
 * that, somebody changed it meanwhile and this person has not seen it.
 */
export async function sendSalaryBatchAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  const batchId = txt(formData, "batch_id");
  if (!batchId) go("Missing batch");
  const sentAt = new Date().toISOString();
  const { data, error } = await admin.from("salary_batches")
    .update({ sent_at: sentAt, sent_by: profile.id } as never)
    .eq("id", batchId).eq("status", "draft").is("sent_at", null).select("id");
  if (error) go(`Could not send: ${error.message}`);
  if ((data ?? []).length === 0) go(BATCH_MOVED);

  const { data: rows, error: rErr } = await admin.from("salary_payments")
    .select("employee_id, month, net, cash_paid, attendance_days, salary_employees(name, salary_type, account_number, ifsc)").eq("batch_id", batchId).eq("status", "draft");
  type Emp = { name: string; salary_type: string | null; account_number: string | null; ifsc: string | null };
  const list = (rows ?? []) as unknown as Array<{ employee_id: string; month: string; net: number; cash_paid: number; attendance_days: number | null; salary_employees: Emp | null }>;
  const total = Math.round(list.reduce((x, r) => x + Number(r.net), 0) * 100) / 100;
  const names = (of: typeof list) => of.slice(0, 5).map((r) => r.salary_employees?.name ?? "").join(", ") + (of.length > 5 ? ` and ${of.length - 5} more` : "");
  const noDays = list.filter((r) => r.salary_employees?.salary_type === "variable" && r.attendance_days == null);
  // Paid whole in cash: nothing for the bank to do, so nothing is missing.
  const settled = (r: (typeof list)[number]) => Number(r.net) === 0 && Number(r.cash_paid) > 0;
  const noBank = list.filter((r) => !settled(r) && (!r.salary_employees?.account_number?.trim() || !r.salary_employees?.ifsc?.trim()));
  const noPay = list.filter((r) => !settled(r) && !(Number(r.net) > 0));
  // Cash the owner has not said yes to yet. Said yes after this, it would
  // come on top of a whole salary from the bank. From the lock above on it
  // can no longer be approved, so what is found here is all there is.
  const ids = new Set(list.map((r) => r.employee_id));
  const { data: open, error: oErr } = list.length
    ? await admin.from("salary_cash_payments").select("employee_id").eq("status", "pending").eq("kind", "salary").eq("month", list[0].month)
    : { data: [], error: null };
  const waiting = ((open ?? []) as Array<{ employee_id: string }>).filter((c) => ids.has(c.employee_id)).map((c) => c.employee_id);
  const noYes = list.filter((r) => waiting.includes(r.employee_id));
  const wrong = rErr || oErr ? (rErr ?? oErr)!.message
    : list.length === 0 ? "nobody is in this batch"
    : noDays.length ? `enter the days of ${names(noDays)}`
    : noBank.length ? `the bank account or IFSC is missing for ${names(noBank)}`
    : noPay.length ? `there is nothing to pay ${names(noPay)}`
    : noYes.length ? `part of the salary of ${names(noYes)} is being paid in cash and waits for the owner to approve it. Send the batch after that`
    : total !== num(formData, "total") ? "an amount changed meanwhile. Check it and send again" : "";
  if (wrong) {
    await admin.from("salary_batches").update({ sent_at: null, sent_by: null } as never).eq("id", batchId).eq("sent_at", sentAt).is("approved_at", null);
    go(`Not sent: ${wrong}`);
  }
  await admin.from("salary_batches").update({ sent_back_at: null, sent_back_note: null } as never).eq("id", batchId);
  void logAudit(profile.id, "salary_batch_sent", "salary_batch", batchId, { rows: list.length, total });
  revalidatePath("/salary");
  go("Sent to the owner for approval");
}

/** Back to a batch, or to the owner's list of batches waiting for approval. */
function goBackOrApprovals(fd: FormData, toast: string): never {
  if (txt(fd, "return_page") === "approvals") redirect(`/salary/approvals?toast=${encodeURIComponent(toast)}`);
  return goBack(fd, "pay", toast);
}

/** Owner (or developer) approves a batch that was sent (mig 198) → its bank
 *  file can be downloaded. */
export async function approveSalaryBatchAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBackOrApprovals(formData, t);
  if (!isBoss(profile)) go("Only an owner can approve a batch");
  const batchId = txt(formData, "batch_id");
  if (!batchId) go("Missing batch");
  // sent_at from the screen: sent back, corrected and sent again is a
  // different batch from the one that was looked at.
  const { data, error } = await admin.from("salary_batches")
    .update({ approved_at: new Date().toISOString(), approved_by: profile.id } as never)
    .eq("id", batchId).is("approved_at", null).eq("sent_at", txt(formData, "sent_at")).select("id");
  if (error) go(`Could not approve: ${error.message}`);
  if ((data ?? []).length === 0) go(BATCH_MOVED);
  void logAudit(profile.id, "salary_batch_approved", "salary_batch", batchId, {});
  revalidatePath("/salary");
  go("Approved. The bank file can be downloaded now");
}

/** Owner (or developer) opens a sent or approved batch again to be corrected. */
export async function sendBackSalaryBatchAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBackOrApprovals(formData, t);
  if (!isBoss(profile)) go("Only an owner can send a batch back");
  const batchId = txt(formData, "batch_id");
  if (!batchId) go("Missing batch");
  const note = txt(formData, "note").slice(0, 300);
  const { data, error } = await admin.from("salary_batches")
    .update({ sent_at: null, sent_by: null, approved_at: null, approved_by: null, sent_back_at: new Date().toISOString(), sent_back_note: note || null } as never)
    .eq("id", batchId).eq("status", "draft").is("hdfc_generated_at", null).not("sent_at", "is", null).select("id");
  if (error) go(`Could not send it back: ${error.message}`);
  if ((data ?? []).length === 0) go(BATCH_MOVED);
  void logAudit(profile.id, "salary_batch_sent_back", "salary_batch", batchId, { note });
  revalidatePath("/salary");
  go("Sent back. It can be changed now");
}

/** Mark ONE batch's draft rows paid (after paying via its bank sheet). */
export async function markSalaryBatchPaidAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  const batchId = txt(formData, "batch_id");
  if (!batchId) go("Missing batch");
  // The owner can take a batch back while the accountant still has it open
  // at this step. That old screen must not mark it paid.
  const { data: is } = await admin.from("salary_batches").select("hdfc_generated_at, approved_at").eq("id", batchId).maybeSingle();
  if (!is) go("This batch was deleted. Nothing was marked as paid");
  const { hdfc_generated_at: filedAt, approved_at: approvedAt } = is as { hdfc_generated_at: string | null; approved_at: string | null };
  if (!filedAt) {
    // No file is fine only when there is nobody in it: all paid in cash.
    const { count: byBank, error: nErr } = await admin.from("salary_payments").select("id", { count: "exact", head: true }).eq("batch_id", batchId).eq("status", "draft").gt("net", 0);
    if (nErr || !approvedAt || (byBank ?? 0) > 0) go("Not marked as paid: download the bank file first");
  }
  if ((filedAt ?? "") !== txt(formData, "filed_at")) go(BATCH_MOVED);
  // Marked paid, a cut bigger than the pay would wipe out advance nobody gave back.
  const { count: below } = await admin.from("salary_payments").select("id", { count: "exact", head: true }).eq("batch_id", batchId).eq("status", "draft").lt("net", 0);
  if ((below ?? 0) > 0) go("Not marked as paid: someone's cuts are more than their pay. Fix it first");
  const now = new Date().toISOString();
  const { data, error } = await admin.from("salary_payments")
    .update({ status: "paid", paid_at: now, paid_by: profile.id } as never)
    .eq("batch_id", batchId).eq("status", "draft")
    .select("id");
  if (error) go(`Could not mark paid: ${error.message}`);
  const n = (data ?? []).length;
  if (n === 0) go("Everyone in this batch is already paid");
  await admin.from("salary_batches")
    .update({ status: "paid", paid_at: now, paid_by: profile.id } as never)
    .eq("id", batchId);
  void logAudit(profile.id, "salary_batch_paid", "salary_batch", batchId, { rows: n });
  revalidatePath("/salary");
  go(`Marked as paid: ${n} employee${n === 1 ? "" : "s"}`);
}

/** Wrap a month's pre-mig-193 UNBATCHED rows into a batch so they use the
 *  same batch flow (HDFC sheet + lock + mark paid). One-time helper. */
export async function groupUnbatchedIntoBatchAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  const month = monthKey(txt(formData, "month"));
  if (!month) go("Pick a month first");
  const { data: batchRow, error: bErr } = await admin
    .from("salary_batches")
    .insert({ month: month!, label: "Earlier rows", scope: { kind: "legacy", values: [] }, created_by: profile.id } as never)
    .select("id")
    .maybeSingle();
  if (bErr || !batchRow) go(`Could not create the batch: ${bErr?.message ?? "run migration 193 first"}`);
  const batchId = (batchRow as { id: string }).id;
  const { data, error } = await admin.from("salary_payments")
    .update({ batch_id: batchId } as never)
    .eq("month", month!).eq("status", "draft").is("batch_id", null).eq("cash_row", false)
    .select("id");
  if (error) go(`Could not group: ${error.message}`);
  const n = (data ?? []).length;
  if (n === 0) {
    await admin.from("salary_batches").delete().eq("id", batchId).then(() => undefined, () => undefined);
    go("Nothing left to put in a batch");
  }
  void logAudit(profile.id, "salary_rows_batched", "salary_batch", batchId, { month: month!, rows: n });
  revalidatePath("/salary");
  go(`${n} employee${n === 1 ? "" : "s"} put in a batch`);
}

/** Owner/developer only — clear a batch's "IN HDFC FILE" lock so the sheet
 *  can be generated again (e.g. the file was lost before uploading). Mirrors
 *  Finance's hdfc_csv_unlocked escape hatch. */
export async function unlockBatchHdfcAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  if (!isBoss(profile)) go("Only the owner can allow the bank file again");
  const batchId = txt(formData, "batch_id");
  if (!batchId) go("Missing batch");
  const { error } = await admin.from("salary_batches")
    .update({ hdfc_generated_at: null, hdfc_generated_by: null } as never)
    .eq("id", batchId).eq("status", "draft");
  if (error) go(`Could not unlock: ${error.message}`);
  void logAudit(profile.id, "salary_batch_hdfc_unlocked", "salary_batch", batchId, {});
  revalidatePath("/salary");
  go("The bank file can be downloaded again");
}

/** Owner/developer only: cancel the bank file and go back to editing. The
 *  approval goes with it, because the amounts are open again and what was
 *  approved may not be what gets paid. unlockBatchHdfcAction is for a LOST
 *  file: same amounts, so its approval stands. */
export async function reopenSalaryBatchAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  if (!isBoss(profile)) go("Only the owner can cancel a bank file");
  const batchId = txt(formData, "batch_id");
  const filedAt = txt(formData, "filed_at");
  if (!batchId || !filedAt) go("Missing batch");
  const { data, error } = await admin.from("salary_batches")
    .update({ hdfc_generated_at: null, hdfc_generated_by: null, approved_at: null, approved_by: null, sent_at: null, sent_by: null, sent_back_at: new Date().toISOString(), sent_back_note: null } as never)
    .eq("id", batchId).eq("status", "draft").eq("hdfc_generated_at", filedAt)
    .select("id");
  if (error) go(`Could not take it back: ${error.message}`);
  if ((data ?? []).length === 0) go(BATCH_MOVED);
  void logAudit(profile.id, "salary_batch_reopened", "salary_batch", batchId, { filed_at: filedAt });
  revalidatePath("/salary");
  go("Taken back. You can change days and amounts now");
}

/** Revert ONE paid row to draft — owner/developer only (mistake fix). */
export async function unmarkSalaryPaymentPaidAction(formData: FormData): Promise<void> {
  const { profile, admin } = await guard();
  const go = (t: string): never => goBack(formData, "pay", t);
  if (!isBoss(profile)) go("Only the owner can change a paid salary");
  const id = txt(formData, "id");
  if (!id) go("Missing row");
  const { data, error } = await admin.from("salary_payments")
    .update({ status: "draft", paid_at: null, paid_by: null } as never)
    .eq("id", id).eq("status", "paid")
    .select("id, batch_id");
  if (error) go(`Could not revert: ${error.message}`);
  if ((data ?? []).length === 0) go("This person is not marked as paid");
  // A paid batch with a reverted row is no longer fully paid — move the batch
  // back to draft so it shows its buttons again.
  const bId = ((data ?? [])[0] as { batch_id?: string | null }).batch_id;
  if (bId) {
    await admin.from("salary_batches")
      .update({ status: "draft", paid_at: null, paid_by: null } as never)
      .eq("id", bId)
      .then(() => undefined, () => undefined);
  }
  void logAudit(profile.id, "salary_payment_unpaid", "salary_payment", id, {});
  revalidatePath("/salary");
  go("Marked as not paid");
}

// ── Import employees from an Excel sheet (Daksh Jul 2026) ────────────
// The PF handler already keeps employees in an Excel in exactly our register
// shape. Rather than retype them, upload that sheet: we find the header row and
// map NAME / FATHER / BANK / IFSC / A/C / FIXED SALARY by label, and read the
// designation from the column just left of SR.NO (exceljs fills merged cells,
// so a group label spanning many rows lands on every row). Two-step — parse →
// preview → import — so NOTHING is written until the user confirms.

type ParsedEmp = { name: string; father: string; organization: string; designation: string; bank: string; ifsc: string; account: string; salary: number };

function xlText(cell: ExcelJS.Cell): string {
  const v = cell.value as unknown;
  if (v == null) return "";
  if (typeof v === "object") {
    if ("richText" in (v as object)) return (v as { richText: Array<{ text: string }> }).richText.map((t) => t.text).join("");
    if ("result" in (v as object)) return String((v as { result: unknown }).result ?? "");
    if ("text" in (v as object)) return String((v as { text: unknown }).text ?? "");
    return "";
  }
  return String(v);
}
const xlDigits = (cell: ExcelJS.Cell) => xlText(cell).replace(/\D/g, "");
const xlNum = (cell: ExcelJS.Cell) => { const n = Number(xlText(cell).replace(/[,\s₹]/g, "")); return Number.isFinite(n) ? n : 0; };
const normH = (v: string) => v.replace(/\s+/g, " ").trim().toUpperCase();

export async function parseSalaryImportAction(
  formData: FormData,
): Promise<{ ok: true; rows: Array<ParsedEmp & { dup: boolean; note: string }>; sheet: string } | { ok: false; error: string }> {
  const { profile } = await requireAuth();
  if (!canUseSalary(profile)) return { ok: false, error: "Not allowed." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose an .xlsx file first." };
  if (file.size > 8 * 1024 * 1024) return { ok: false, error: "File too large (max 8 MB)." };

  let wb: ExcelJS.Workbook;
  try {
    wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await file.arrayBuffer()) as never);
  } catch {
    return { ok: false, error: "Could not read the file — is it a real .xlsx?" };
  }
  const ws = wb.worksheets[0];
  if (!ws) return { ok: false, error: "The workbook has no sheets." };

  // Locate the header row + map the columns we care about by their labels.
  let headerRow = -1;
  const col: Partial<Record<"name" | "father" | "bank" | "ifsc" | "acc" | "salary" | "sr", number>> = {};
  for (let r = 1; r <= Math.min(25, ws.rowCount); r++) {
    const row = ws.getRow(r);
    const f: Partial<Record<"name" | "father" | "bank" | "ifsc" | "acc" | "salary" | "sr", number>> = {};
    for (let c = 1; c <= ws.columnCount; c++) {
      const h = normH(xlText(row.getCell(c)));
      if (!h) continue;
      if (h === "NAME" && f.name == null) f.name = c;
      else if (h.includes("FATHER") && f.father == null) f.father = c;
      else if (h.includes("BANK") && h.includes("NAME") && f.bank == null) f.bank = c;
      else if (h.includes("IFSC") && f.ifsc == null) f.ifsc = c;
      else if ((h.includes("A/C") || h.includes("ACCOUNT")) && f.acc == null) f.acc = c;
      else if (h.includes("FIXED") && h.includes("SALARY") && f.salary == null) f.salary = c;
      else if (h.includes("SR") && f.sr == null) f.sr = c;
    }
    if (f.name != null && (f.father != null || f.ifsc != null || f.bank != null)) {
      headerRow = r; Object.assign(col, f); break;
    }
  }
  if (headerRow < 0 || col.name == null) {
    return { ok: false, error: "Couldn't find a header row with NAME / FATHER / BANK / IFSC. Use the same column layout as the PF register." };
  }
  // Designation = the column just left of SR.NO (else two left of NAME).
  // Organization / site = one further left again (the handler sheet nests
  // designations under a site column). Both merge-fill via exceljs.
  const desigCol = col.sr != null ? col.sr - 1 : col.name - 2;
  const orgCol = desigCol - 1;

  const parsed: ParsedEmp[] = [];
  let carried = "";
  let carriedOrg = "";
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const name = xlText(row.getCell(col.name)).replace(/\s+/g, " ").trim();
    if (!name || normH(name) === "TOTAL") continue;
    const desigRaw = desigCol >= 1 ? xlText(row.getCell(desigCol)).replace(/\s+/g, " ").trim() : "";
    if (desigRaw && normH(desigRaw) !== "TOTAL") carried = desigRaw;
    const orgRaw = orgCol >= 1 ? xlText(row.getCell(orgCol)).replace(/\s+/g, " ").trim() : "";
    if (orgRaw && normH(orgRaw) !== "TOTAL") carriedOrg = orgRaw;
    const designation = desigRaw || carried;
    const organization = orgRaw || carriedOrg;
    parsed.push({
      name,
      father: col.father ? xlText(row.getCell(col.father)).replace(/\s+/g, " ").trim() : "",
      // If the two left columns turned out identical (a merged single label),
      // don't duplicate it — keep it as the designation and leave org blank.
      organization: organization && organization !== designation ? organization : "",
      designation,
      bank: col.bank ? xlText(row.getCell(col.bank)).replace(/\s+/g, " ").trim() : "",
      ifsc: col.ifsc ? normH(xlText(row.getCell(col.ifsc))).replace(/\s/g, "") : "",
      account: col.acc ? xlDigits(row.getCell(col.acc)) : "",
      salary: col.salary ? xlNum(row.getCell(col.salary)) : 0,
    });
  }
  if (parsed.length === 0) return { ok: false, error: "No employee rows found under the header." };

  // Flag duplicates against what's already in the DB (by account, then name).
  const admin = createAdminSupabaseClient();
  const { data: existing } = await admin.from("salary_employees").select("name, account_number");
  const existAcc = new Set(((existing ?? []) as Array<{ account_number: string | null }>).map((e) => (e.account_number ?? "").replace(/\D/g, "")).filter(Boolean));
  const existName = new Set(((existing ?? []) as Array<{ name: string | null }>).map((e) => normH(e.name ?? "")).filter(Boolean));
  const seenAcc = new Set<string>();
  const rows = parsed.map((p) => {
    let dup = false; let note = "";
    if (p.account && existAcc.has(p.account)) { dup = true; note = "A/c already in system"; }
    else if (existName.has(normH(p.name))) { dup = true; note = "Name already in system"; }
    else if (p.account && seenAcc.has(p.account)) { dup = true; note = "Duplicate A/c in this file"; }
    if (p.account) seenAcc.add(p.account);
    return { ...p, dup, note };
  });
  return { ok: true, rows, sheet: ws.name };
}

export async function importSalaryEmployeesAction(
  rows: ParsedEmp[],
  pfEnabled: boolean,
): Promise<{ ok: true; inserted: number; skipped: number } | { ok: false; error: string }> {
  const { profile } = await requireAuth();
  if (!canUseSalary(profile)) return { ok: false, error: "Not allowed." };
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r && String(r.name || "").trim());
  if (list.length === 0) return { ok: false, error: "Nothing to import." };

  const admin = createAdminSupabaseClient();
  // Re-check dupes server-side so a stale preview can't double-insert.
  const { data: existing } = await admin.from("salary_employees").select("account_number");
  const existAcc = new Set(((existing ?? []) as Array<{ account_number: string | null }>).map((e) => (e.account_number ?? "").replace(/\D/g, "")).filter(Boolean));

  const toInsert: Array<Record<string, unknown>> = [];
  let skipped = 0;
  const seen = new Set<string>();
  for (const r of list) {
    const acc = String(r.account || "").replace(/\D/g, "");
    if (acc && (existAcc.has(acc) || seen.has(acc))) { skipped += 1; continue; }
    if (acc) seen.add(acc);
    const name = String(r.name).replace(/\s+/g, " ").trim();
    const beneficiary = name.toUpperCase().replace(/[^A-Z0-9 .]/g, " ").replace(/\s+/g, " ").trim().slice(0, 20);
    toInsert.push({
      name,
      father_name: String(r.father || "").trim() || null,
      organization: String(r.organization || "").trim() || null,
      designation: String(r.designation || "").trim() || null,
      bank_name: String(r.bank || "").trim() || null,
      account_number: acc || null,
      ifsc: String(r.ifsc || "").toUpperCase().replace(/\s+/g, "") || null,
      beneficiary_name: beneficiary || null,
      monthly_salary: Number(r.salary) > 0 ? Math.round(Number(r.salary) * 100) / 100 : 0,
      // Imported employees default to FIXED — flip the per-employee toggle
      // to "By attendance" afterwards for anyone paid by days present.
      salary_type: "fixed",
      pf_enabled: !!pfEnabled,
      pf_percent: 12,
      is_active: true,
      created_by: profile.id,
    });
  }
  if (toInsert.length === 0) return { ok: false, error: `All ${list.length} row(s) already exist — nothing new to import.` };
  const { error } = await admin.from("salary_employees").insert(toInsert as never);
  if (error) return { ok: false, error: error.message };
  void logAudit(profile.id, "salary_employees_imported", "salary_employee", "batch", { inserted: toInsert.length, skipped });
  revalidatePath("/salary");
  return { ok: true, inserted: toInsert.length, skipped };
}
