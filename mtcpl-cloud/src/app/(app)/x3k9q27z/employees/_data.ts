// Server-side loaders of the Cash Employees pages (mig 260).
//
// The same people as the Employees department, plus those paid only in cash.
// Nothing here is copied: a person, their months and their advance are the
// office's own rows, so the two sides cannot disagree.

import { advanceDue, advanceOpenTo, NO_ADVANCE, payFigures } from "@/lib/salary-permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { allRows, loadAdvanceStandings, loadEmployees, mapEmployee } from "../../salary/_data";
import type { SalaryEmployee } from "../../salary/salary-types";
import { todayIst } from "../../salary/salary-format";
import type { CashMonth, CashPerson, CashWho, PayInfo } from "./types";

type Admin = ReturnType<typeof createAdminSupabaseClient>;
type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v) || 0;
const round = (n: number) => Math.round(n * 100) / 100;

/** This month and the two before it. Cash is paid for no other. */
export function payMonths(): string[] {
  const [y, m] = todayIst().split("-").map(Number);
  return [0, 1, 2].map((back) => new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7));
}
/** The month being paid: a salary is given in the first days of the next one. */
export function usualMonth(): string {
  const [now, before] = payMonths();
  return Number(todayIst().slice(8)) <= 15 ? before : now;
}

/** PF, ESI and TDS are the bank side's. A month settled in cash has none,
 *  also if the person was given them later. */
export const inCash = (e: SalaryEmployee): SalaryEmployee => ({ ...e, pfEnabled: false, esiEnabled: false, tdsEnabled: false });

const whoOf = (e: SalaryEmployee): CashWho => ({
  id: e.id, name: e.name, fatherName: e.fatherName, phone: e.phone, organization: e.organization, designation: e.designation,
  salaryType: e.salaryType, rate: e.salaryType === "variable" ? e.dailySalary ?? 0 : e.monthlySalary, isActive: e.isActive, cashOnly: e.cashOnly,
});

/** One month, from its salary row if there is one, or from the person's
 *  settings if the office has not started it yet. */
function monthOf(e: SalaryEmployee, ym: string, row: Row | undefined, cash: Row[], sent: Set<string>): CashMonth {
  const of = (status: string) => round(cash.filter((c) => c.status === status).reduce((a, c) => a + num(c.amount), 0));
  const waiting = of("pending");
  const paid = of("confirmed");
  const mine = row ? !!row.cash_row : e.cashOnly;
  const daily = e.salaryType === "variable";
  if (!row) {
    const f = payFigures(mine ? inCash(e) : e, null, { absentDays: null, otAmount: 0, advance: 0, otherDeduction: 0, addition: 0, cashPaid: paid }, `${ym}-01`);
    return {
      month: ym, state: "open", mine, known: !daily, days: null, earned: f.gross, cuts: f.pfAmount + f.esiAmount + f.tdsAmount, advance: 0, other: 0,
      cash: paid, waiting, bank: 0, left: round(f.net - waiting),
    };
  }
  const done = row.status === "paid";
  const days = daily ? row.attendance_days : row.absent_days;
  return {
    month: ym, state: done ? "paid" : sent.has(String(row.batch_id)) ? "sent" : "open", mine, known: done || !daily || row.attendance_days != null,
    days: days == null ? null : num(days), earned: num(row.gross), cuts: round(num(row.pf_amount) + num(row.esi_amount) + num(row.tds_amount)), advance: num(row.advance),
    other: round(num(row.ot_amount) + num(row.addition) - num(row.other_deduction)),
    // A paid month keeps what was true on the day it was paid.
    cash: done ? num(row.cash_paid) : paid, waiting, bank: done && !mine ? num(row.net) : 0, left: done ? 0 : round(num(row.net) - waiting),
  };
}

/** Everybody, with where they stand in one month. */
export async function loadCashPeople(admin: Admin, ym: string): Promise<{ people: CashPerson[]; employees: SalaryEmployee[] }> {
  const key = `${ym}-01`;
  const [{ employees }, rows, cash, batches, standings] = await Promise.all([
    loadEmployees(admin, true),
    allRows<Row>((a, b) => admin.from("salary_payments").select("*").eq("month", key).order("id").range(a, b)),
    allRows<Row>((a, b) => admin.from("salary_cash_payments").select("employee_id, amount, status").eq("month", key).in("status", ["pending", "confirmed"]).order("id").range(a, b)),
    admin.from("salary_batches").select("id").eq("month", key).not("sent_at", "is", null),
    loadAdvanceStandings(admin),
  ]);
  if (batches.error) throw new Error(batches.error.message);
  const sent = new Set(((batches.data ?? []) as Array<{ id: string }>).map((b) => b.id));
  const rowOf = new Map(rows.map((r) => [String(r.employee_id), r] as const));
  const cashOf = new Map<string, Row[]>();
  for (const c of cash) cashOf.set(String(c.employee_id), [...(cashOf.get(String(c.employee_id)) ?? []), c]);
  return {
    employees,
    people: employees.map((e) => {
      const row = rowOf.get(e.id);
      return { ...whoOf(e), rowId: row ? String(row.id) : null, advanceDue: advanceDue(standings.get(e.id) ?? NO_ADVANCE), now: monthOf(e, ym, row, cashOf.get(e.id) ?? [], sent) };
    }),
  };
}

/** One person, for the Pay box. `every` adds all their older months. */
export async function loadPayInfo(admin: Admin, id: string, every = false): Promise<PayInfo | null> {
  const pick = payMonths();
  const [emp, rows, cash, standings] = await Promise.all([
    admin.from("salary_employees").select("*").eq("id", id).maybeSingle(),
    allRows<Row>((a, b) => admin.from("salary_payments").select("*").eq("employee_id", id).order("month", { ascending: false }).range(a, b)),
    allRows<Row>((a, b) => admin.from("salary_cash_payments").select("id, kind, month, amount, status").eq("employee_id", id).order("id").range(a, b)),
    loadAdvanceStandings(admin, id),
  ]);
  if (emp.error) throw new Error(emp.error.message);
  if (!emp.data) return null;
  const e = mapEmployee(emp.data as Row);

  const open = rows.filter((r) => r.status === "draft" && r.batch_id).map((r) => String(r.batch_id));
  const batches = open.length ? await admin.from("salary_batches").select("id").in("id", open).not("sent_at", "is", null) : null;
  if (batches?.error) throw new Error(batches.error.message);
  const sent = new Set(((batches?.data ?? []) as Array<{ id: string }>).map((b) => b.id));

  const live = cash.filter((c) => c.kind === "salary" && (c.status === "pending" || c.status === "confirmed"));
  const ymOf = (r: Row) => String(r.month).slice(0, 7);
  const list = [...new Set([...pick, ...(every ? [...rows, ...live].map(ymOf) : [])])].sort().reverse();
  const months = list.map((ym) => monthOf(e, ym, rows.find((r) => ymOf(r) === ym), live.filter((c) => ymOf(c) === ym), sent));

  const st = standings.get(id) ?? NO_ADVANCE;
  const first = usualMonth();
  const order = [first, ...pick.filter((m) => m !== first)].map((m) => months.find((x) => x.month === m)!);
  return {
    who: whoOf(e), seen: cash.length, advanceDue: advanceDue(st), months,
    advanceOpen: Object.fromEntries(months.map((m) => [m.month, advanceOpenTo(st, m.advance)])),
    start: (order.find((m) => m.state === "open" && (!m.known || m.left > 0)) ?? order.find((m) => m.state === "open") ?? order[0]).month,
  };
}
