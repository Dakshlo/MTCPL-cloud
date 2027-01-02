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
import { advanceOpenTo, payFigures } from "@/lib/salary-permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { inr, monthLabel } from "../../salary/salary-format";
import { inCash, loadCashPeople, monthOver, payInfoOf, payMonths, readPerson, usualMonth, type PersonBook } from "./_data";
import { inRupees, mostDays, tooManyDays, type CashMonth, type CashPerson, type PayInfo } from "./types";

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

/* ── Answering ─────────────────────────────────────────────────────── */

type Go = (toast: string) => never;
class Said extends Error { constructor(readonly toast: string) { super(toast); } }

/**
 * Runs it and answers with the words to show, with the screen it was pressed
 * on brought up to date in the same answer.
 *
 * It used to redirect to where the person already was. To do that the server
 * asks itself for the whole page over the internet, sign-in and all, before
 * it answers. Now only what leaves the screen redirects: the ledger, which
 * shows its message from the address, and a person who is no longer there.
 */
async function told(fd: FormData, run: (go: Go) => Promise<void>): Promise<{ toast: string }> {
  let toast = "";
  try { await run((t) => { throw new Said(t); }); } catch (e) {
    if (!(e instanceof Said)) throw e;
    toast = e.toast;
  }
  revalidatePath("/x3k9q27z", "layout");
  revalidatePath("/salary", "layout");
  const to = txt(fd, "return_to");
  if (to) redirect(`${to === "ledger" ? "/x3k9q27z" : HOME}?${new URLSearchParams({ toast })}`, RedirectType.replace);
  return { toast };
}

/* ── Paying ────────────────────────────────────────────────────────── */

/** For the Pay box, each time it opens. */
export async function payInfoAction(id: string): Promise<PayInfo | null> {
  const { admin } = await guard();
  const b = UUID.test(id) ? await readPerson(admin, id) : null;
  return b && payInfoOf(b);
}

/** Whom to pay, on the ledger: with the month being paid, so that the box
 *  has something to open with. */
export async function payeesAction(): Promise<CashPerson[]> {
  const { admin } = await guard();
  return (await loadCashPeople(admin, usualMonth())).people.filter((p) => p.isActive);
}

/**
 * What to save for a month when days or the advance to cut were entered, or
 * why not. Null when that is what it already says, unless `again`: then it
 * is worked out afresh, because the salary itself changed.
 *
 * The advance is only for a month settled in cash: what is cut from a salary
 * the bank pays is the office's to say, on Pay salary.
 */
function monthChange({ e, standing }: PersonBook, m: CashMonth, change: { days?: number | null; advance?: number }, again = false): { wrong: string } | { row: { gross: number; left: number; [k: string]: unknown } } | null {
  const daily = e.salaryType === "variable";
  const key = `${m.month}-01`;
  const days = change.days !== undefined ? change.days : m.days;
  const advance = m.mine ? change.advance ?? m.advance : m.advance;
  const over = monthOver(m.month);
  if (!again && days === m.days && advance === m.advance && !(m.aside && over)) return null;

  const max = mostDays(daily, m.mine, m.month);
  if (days != null && !(days >= 0 && days <= max)) return { wrong: tooManyDays(daily, m.mine, monthLabel(m.month), max) };
  const f = inRupees(m.mine, payFigures(
    m.mine ? inCash(e) : e, daily ? days : null,
    { absentDays: daily ? null : days, otAmount: m.other, advance, otherDeduction: 0, addition: 0, cashPaid: m.cash }, key,
  ));
  if (advance !== m.advance) {
    const open = advanceOpenTo(standing, m.advance);
    if (advance < 0 || advance > open) return { wrong: `only ${inr(open)} of advance is left to cut` };
    if (daily && days == null) return { wrong: "enter the days first, then cut the advance" };
    if (advance > f.gross) return { wrong: `the advance to cut is more than the pay of ${inr(f.gross)}` };
  }
  return {
    row: {
      [daily ? "days" : "absent"]: days, gross: f.gross, pf: f.pfAmount, esi: f.esiAmount, tds: f.tdsAmount, ...(m.mine ? { advance } : {}),
      // Days worked so far must not reach the office as the whole month.
      // Days absent so far are days absent either way.
      whole: !daily || over,
      left: Math.round((f.net - m.waiting) * 100) / 100,
    },
  };
}

/**
 * After somebody's salary was entered or corrected: the months still to be
 * paid in cash are worked out on the new one. Days can be there before the
 * salary is (the attendance machine's people came with none), and a month
 * keeps what it came to, so without this it would stay at nothing.
 * Answers with the months that changed.
 */
async function workOutAgain(admin: Awaited<ReturnType<typeof guard>>["admin"], id: string, by: string | null): Promise<string[]> {
  const b = await readPerson(admin, id);
  if (!b) return [];
  const has = new Set(b.rows.filter((r) => r.cash_row).map((r) => String(r.month).slice(0, 7)));
  const open = payInfoOf(b).months.filter((m) => m.mine && m.state === "open" && has.has(m.month));
  const done = await Promise.all(open.map(async (m) => {
    const c = monthChange(b, m, {}, true);
    if (!c || "wrong" in c || c.row.gross === m.earned) return null;
    const { error } = await admin.rpc("ledger_cash_month_save" as never, { p_employee: id, p_month: `${m.month}-01`, p_row: c.row, p_by: by } as never);
    if (error) throw new Error(error.message);
    void logAudit(by ?? "", "ledger_cash_month", "salary_employee", id, { month: `${m.month}-01`, ...c.row, was_gross: m.earned });
    return monthLabel(m.month);
  }));
  return done.filter((x): x is string => !!x);
}

/** Days typed down the list. Answers with the month as it is now, so the
 *  list shows it without being read again. */
export async function saveCashDaysAction(id: string, ym: string, days: number | null): Promise<{ error: string } | { error: null; now: CashMonth; advanceOpen: number }> {
  const { admin, by } = await guard();
  const b = UUID.test(id) ? await readPerson(admin, id) : null;
  const m = b && payMonths().includes(ym) ? payInfoOf(b).months.find((x) => x.month === ym) : null;
  if (!b || !m) return { error: "Reload the page." };
  const c = monthChange(b, m, { days: days == null ? null : Math.round(Number(days) * 100) / 100 });
  if (c && "wrong" in c) return { error: c.wrong };
  if (c) {
    const { error } = await admin.rpc("ledger_cash_month_save" as never, { p_employee: id, p_month: `${ym}-01`, p_row: c.row, p_by: by } as never);
    if (error) return { error: error.message };
    void logAudit(by ?? "", "ledger_cash_month", "salary_employee", id, { month: `${ym}-01`, ...c.row, was_days: m.days });
  }
  const after = await readPerson(admin, id);
  if (!after) return { error: "Reload the page." };
  const info = payInfoOf(after);
  return { error: null, now: info.months.find((x) => x.month === ym)!, advanceOpen: info.advanceOpen[ym] };
}

/** Salary or an advance, in cash, out of the Office account. */
export async function payEmployeeAction(formData: FormData): Promise<{ toast: string }> {
  const { profile, admin, by, boss } = await guard();
  return told(formData, async (go) => {
    const id = txt(formData, "employee_id");
    const b = UUID.test(id) ? await readPerson(admin, id) : null;
    if (!b) return go("Not saved: this employee is no longer here");
    const { e } = b;
    const salary = txt(formData, "kind") === "salary";
    const ym = txt(formData, "month");
    const amount = num(formData, "amount");
    const note = txt(formData, "note").slice(0, 200);
    if (amount < 0 || amount > 9_999_999) go("Not saved: check the amount");
    const common = {
      p_employee: e.id, p_amount: amount, p_note: note, p_by: by, p_pending: !boss, p_seen: num(formData, "seen"),
      p_ledger_note: [[e.name, e.organization].filter(Boolean).join(", "), salary ? `${monthLabel(ym)} salary` : "Advance", note].filter(Boolean).join(" · "),
    };

    if (!salary) {
      if (!(amount > 0)) go("Not saved: enter the amount");
      const { data, error } = await admin.rpc("ledger_cash_pay" as never, { ...common, p_kind: "advance", p_month: null, p_gross: 0 } as never);
      if (error) go(`Not saved: ${error.message}`);
      void logAudit(profile.id, "ledger_cash_pay", "salary_cash_payment", String(data), { employee_id: e.id, kind: "advance", month: null, amount, pending: !boss });
      return go(boss ? "Advance saved" : "Sent to the owner for approval");
    }

    const m = payMonths().includes(ym) ? payInfoOf(b).months.find((x) => x.month === ym) : null;
    if (!m) return go("Not saved: choose the month");
    const c = monthChange(b, m, {
      ...(formData.has("days") ? { days: txt(formData, "days") === "" ? null : num(formData, "days") } : {}),
      ...(formData.has("advance_cut") ? { advance: num(formData, "advance_cut") } : {}),
    });
    if (c && "wrong" in c) return go(`Not saved: ${c.wrong}`);
    if (amount === 0 && !c) go("Not saved: enter the amount");
    const known = c ? e.salaryType !== "variable" || c.row.days != null : m.known;
    const left = c ? c.row.left : m.left;
    if (amount > 0 && m.state === "open" && known && !((e.salaryType === "variable" ? e.dailySalary : e.monthlySalary) ?? 0)) go("Not saved: enter their salary first");
    if (m.state === "open" && known && amount > left) go(`Not saved: only ${inr(Math.max(0, left))} is left of ${monthLabel(ym)} salary. Give the rest as an advance`);

    // Days and payment in one step: neither is saved without the other.
    const { data, error } = await admin.rpc("ledger_cash_salary" as never, { ...common, p_month: `${ym}-01`, p_row: c?.row ?? null, p_gross: c?.row.gross ?? m.earned } as never);
    if (error) go(`Not saved: ${error.message}`);
    if (c) void logAudit(profile.id, "ledger_cash_month", "salary_employee", e.id, { month: `${ym}-01`, ...c.row, was_days: m.days, was_advance: m.advance });
    if (data) void logAudit(profile.id, "ledger_cash_pay", "salary_cash_payment", String(data), { employee_id: e.id, kind: "salary", month: ym, amount, pending: !boss });
    // No name and no amount: on the ledger this goes through the address,
    // and the browser keeps every address in its history.
    go(!data ? "Saved" : boss ? "Salary payment saved" : "Sent to the owner for approval");
  });
}

/** Entered by mistake. The cash goes back to the Office account. */
export async function cancelCashPaymentAction(formData: FormData): Promise<{ toast: string }> {
  const { profile, admin, by, boss } = await guard();
  return told(formData, async (go) => {
    if (!boss) go("Only the owner can cancel a payment");
    const entry = txt(formData, "entry");
    const reason = txt(formData, "reason").slice(0, 300);
    if (!reason) go("Not cancelled: write the reason");
    const { error } = await admin.rpc("ledger_cash_cancel" as never, { p_entry: entry, p_by: by, p_reason: reason } as never);
    if (error) go(`Not cancelled: ${error.message}`);
    void logAudit(profile.id, "ledger_cash_cancel", "personal_ledger", entry, { reason });
    go("Payment cancelled. The cash is back in the Office account");
  });
}

/** More was paid than earned: what is above becomes an advance. */
export async function cashExtraAction(formData: FormData): Promise<{ toast: string }> {
  const { profile, admin, by } = await guard();
  return told(formData, async (go) => {
    const { data, error } = await admin.rpc("ledger_cash_extra" as never, { p_row: txt(formData, "row"), p_by: by } as never);
    if (error) go(`Not changed: ${error.message}`);
    void logAudit(profile.id, "ledger_cash_extra", "salary_payment", txt(formData, "row"), { extra: Number(data) });
    go("Made an advance");
  });
}

/* ── People paid only in cash ──────────────────────────────────────── */

const FIELDS: Array<[string, string]> = [
  ["name", "Name"], ["father_name", "Father / husband"], ["phone", "Phone"], ["organization", "Organization"], ["designation", "Designation"],
  ["salary_type", "Salary type"], ["monthly_salary", "Monthly salary"], ["daily_salary", "Daily salary"],
];

/** Seven things, no more. Somebody the office pays by bank is changed in
 *  Employees: this form does not know their PF or their account. */
export async function saveCashEmployeeAction(formData: FormData): Promise<{ toast: string }> {
  const { profile, admin, by } = await guard();
  return told(formData, async (go) => {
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
      const paid = changes.some((c) => ["Salary type", "Monthly salary", "Daily salary"].includes(c.field)) ? await workOutAgain(admin, id, by) : [];
      go(paid.length ? `Saved. ${paid.join(" and ")} worked out on this salary` : "Saved");
    }
    const { data, error } = await admin.from("salary_employees").insert({
      ...row, cash_only: true, pf_enabled: false, esi_enabled: false, tds_enabled: false, created_by: by,
      // So the bank file has a name for them if they are ever paid by bank too.
      beneficiary_name: name.toUpperCase().replace(/[^A-Z0-9 .]/g, " ").replace(/\s+/g, " ").trim().slice(0, 20) || null,
    } as never).select("id").single();
    if (error) go(`Not added: ${error.message}`);
    void logAudit(profile.id, "ledger_employee_added", "salary_employee", (data as unknown as { id: string }).id, { name, added: true });
    go("Employee added");
  });
}

export async function toggleCashEmployeeAction(formData: FormData): Promise<{ toast: string }> {
  const { profile, admin } = await guard();
  return told(formData, async (go) => {
    const id = txt(formData, "id");
    const active = txt(formData, "active") === "1";
    const { data, error } = await admin.from("salary_employees").update({ is_active: active, updated_at: new Date().toISOString() } as never).eq("id", id).eq("cash_only", true).select("id");
    if (error || (data ?? []).length === 0) go(`Could not change it${error ? `: ${error.message}` : ""}`);
    void logAudit(profile.id, active ? "ledger_employee_activated" : "ledger_employee_deactivated", "salary_employee", id, {});
    go(active ? "Active again" : "Made inactive");
  });
}

/** From now on the office sees them in Employees and can pay them by bank.
 *  One way: once they have bank salaries, hiding them would hide those. */
export async function addToEmployeesAction(formData: FormData): Promise<{ toast: string }> {
  const { profile, admin, boss } = await guard();
  return told(formData, async (go) => {
    if (!boss) go("Only the owner can add somebody to Employees");
    const id = txt(formData, "id");
    const { data, error } = await admin.from("salary_employees").update({ cash_only: false, updated_at: new Date().toISOString() } as never).eq("id", id).eq("cash_only", true).select("name");
    if (error || (data ?? []).length === 0) go(`Could not add them${error ? `: ${error.message}` : ""}`);
    void logAudit(profile.id, "ledger_employee_to_bank", "salary_employee", id, {});
    go("Now in Employees too. Add the bank details there");
  });
}

export async function deleteCashEmployeeAction(formData: FormData): Promise<{ toast: string }> {
  const { profile, admin, boss } = await guard();
  return told(formData, async (go) => {
    if (!boss) go("Only the owner can delete an employee");
    const id = txt(formData, "id");
    const { count, error: cErr } = await admin.from("salary_cash_payments").select("id", { count: "exact", head: true }).eq("employee_id", id);
    if (cErr || (count ?? 0) > 0) go("Not deleted: this person was paid, and deleting them would delete that record. Use Deactivate instead");
    const { data, error } = await admin.from("salary_employees").delete().eq("id", id).eq("cash_only", true).select("name");
    if (error || (data ?? []).length === 0) go(`Could not delete${error ? `: ${error.message}` : ""}`);
    void logAudit(profile.id, "ledger_employee_deleted", "salary_employee", id, { name: (data as unknown as Array<{ name: string }>)[0].name });
    // Their own page has nobody to show any more.
    if (txt(formData, "return_person")) formData.set("return_to", "list");
    go("Employee deleted");
  });
}
