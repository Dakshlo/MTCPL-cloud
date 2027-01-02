// Server-side loaders of the Cash Employees pages (mig 260).
//
// The same people as the Employees department, plus those paid only in cash.
// Nothing here is copied: a person, their months and their advance are the
// office's own rows, so the two sides cannot disagree.

import { advanceDue, advanceOpenTo, daysInSalaryMonth, NO_ADVANCE, payFigures, type AdvanceStanding } from "@/lib/salary-permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { allRows, loadAdvanceStandings, loadEmployees, mapEmployee } from "../../salary/_data";
import type { SalaryEmployee } from "../../salary/salary-types";
import { todayIst } from "../../salary/salary-format";
import { inRupees, restOfMonth, type CashMonth, type CashPerson, type CashWho, type PayInfo } from "./types";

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

/** On its last day a month counts as over: salaries are paid that evening. */
export const monthOver = (ym: string) => todayIst() >= `${ym}-${daysInSalaryMonth(`${ym}-01`)}`;

/** PF, ESI and TDS are the bank side's. A month settled in cash has none,
 *  also if the person was given them later. */
export const inCash = (e: SalaryEmployee): SalaryEmployee => ({ ...e, pfEnabled: false, esiEnabled: false, tdsEnabled: false });

const whoOf = (e: SalaryEmployee): CashWho => ({
  id: e.id, name: e.name, fatherName: e.fatherName, phone: e.phone, organization: e.organization, designation: e.designation,
  salaryType: e.salaryType, rate: e.salaryType === "variable" ? e.dailySalary ?? 0 : e.monthlySalary, isActive: e.isActive, cashOnly: e.cashOnly,
  pf: e.pfEnabled ? e.pfPercent : 0, esi: e.esiEnabled ? e.esiPercent : 0, tds: e.tdsEnabled ? e.tdsPercent : 0,
});

/**
 * One month, from its salary row if there is one, or from the person's
 * settings if the office has not started it yet. `aside` are the days typed
 * here that are not on the row (mig 261). The row's own always win.
 *
 * On a fixed salary's row, no days means all of them. So days counted while
 * the month was still running are forgotten once it is over: 12 on the 12th
 * must not pay somebody for 12 days when the office says the whole month.
 */
function monthOf(e: SalaryEmployee, ym: string, row: Row | undefined, cash: Row[], sent: Set<string>, aside: Row | undefined): CashMonth {
  const of = (status: string) => round(cash.filter((c) => c.status === status).reduce((a, c) => a + num(c.amount), 0));
  const waiting = of("pending");
  const paid = of("confirmed");
  const mine = row ? !!row.cash_row : e.cashOnly;
  const daily = e.salaryType === "variable";
  const col = daily ? "attendance_days" : "absent_days";
  const done = row?.status === "paid";
  const state = done ? "paid" as const : row && sent.has(String(row.batch_id)) ? "sent" as const : "open" as const;
  const other = row ? round(num(row.ot_amount) + num(row.addition) - num(row.other_deduction)) : 0;
  const shown = (v: unknown) => (v == null ? null : daily ? num(v) : restOfMonth(ym, num(v)));
  const soFar = !!aside && todayIst(Date.parse(String(aside.saved_at))) < `${ym}-${daysInSalaryMonth(ym)}`;
  const kept = state === "open" && row?.[col] == null && (daily || !soFar || !monthOver(ym)) ? aside?.[col] ?? null : null;

  if (!row || kept != null) {
    const days = shown(kept);
    const f = inRupees(mine, payFigures(
      mine ? inCash(e) : e, daily ? days : null,
      { absentDays: daily || kept == null ? null : num(kept), otAmount: num(row?.ot_amount), advance: num(row?.advance), otherDeduction: num(row?.other_deduction), addition: num(row?.addition), cashPaid: paid },
      `${ym}-01`,
    ));
    return {
      month: ym, state, mine, known: !daily || days != null, days, aside: kept != null, earned: f.gross, cuts: round(f.pfAmount + f.esiAmount + f.tdsAmount), advance: num(row?.advance), other,
      cash: paid, waiting, bank: 0, left: round(f.net - waiting),
    };
  }
  const days = shown(row[col]);
  return {
    month: ym, state, mine, known: done || !daily || days != null, days, aside: false,
    earned: num(row.gross), cuts: round(num(row.pf_amount) + num(row.esi_amount) + num(row.tds_amount)), advance: num(row.advance), other,
    // A paid month keeps what was true on the day it was paid.
    cash: done ? num(row.cash_paid) : paid, waiting, bank: done && !mine ? num(row.net) : 0, left: done ? 0 : round(num(row.net) - waiting),
  };
}

/** Everybody, with where they stand in one month. */
export async function loadCashPeople(admin: Admin, ym: string): Promise<{ people: CashPerson[]; employees: SalaryEmployee[] }> {
  const key = `${ym}-01`;
  const [{ employees }, rows, cash, batches, standings, aside] = await Promise.all([
    loadEmployees(admin, true),
    allRows<Row>((a, b) => admin.from("salary_payments").select("*").eq("month", key).order("id").range(a, b)),
    allRows<Row>((a, b) => admin.from("salary_cash_payments").select("employee_id, amount, status").eq("month", key).in("status", ["pending", "confirmed"]).order("id").range(a, b)),
    admin.from("salary_batches").select("id").eq("month", key).not("sent_at", "is", null),
    loadAdvanceStandings(admin),
    allRows<Row>((a, b) => admin.from("salary_cash_days").select("employee_id, attendance_days, absent_days, saved_at").eq("month", key).order("employee_id").range(a, b)),
  ]);
  if (batches.error) throw new Error(batches.error.message);
  const sent = new Set(((batches.data ?? []) as Array<{ id: string }>).map((b) => b.id));
  const rowOf = new Map(rows.map((r) => [String(r.employee_id), r] as const));
  const asideOf = new Map(aside.map((r) => [String(r.employee_id), r] as const));
  const cashOf = new Map<string, Row[]>();
  for (const c of cash) cashOf.set(String(c.employee_id), [...(cashOf.get(String(c.employee_id)) ?? []), c]);
  return {
    employees,
    people: employees.map((e) => {
      const row = rowOf.get(e.id);
      const st = standings.get(e.id) ?? NO_ADVANCE;
      const now = monthOf(e, ym, row, cashOf.get(e.id) ?? [], sent, asideOf.get(e.id));
      return { ...whoOf(e), rowId: row ? String(row.id) : null, advanceDue: advanceDue(st), advanceOpen: advanceOpenTo(st, now.advance), now };
    }),
  };
}

/** Everything the cash side knows of one person, in one go: nothing here
 *  waits for anything else. */
export type PersonBook = { e: SalaryEmployee; rows: Row[]; cash: Row[]; aside: Row[]; sent: Set<string>; standing: AdvanceStanding };
export async function readPerson(admin: Admin, id: string): Promise<PersonBook | null> {
  const [emp, rows, cash, aside, batches, standings] = await Promise.all([
    admin.from("salary_employees").select("*").eq("id", id).maybeSingle(),
    allRows<Row>((a, b) => admin.from("salary_payments").select("*").eq("employee_id", id).order("month", { ascending: false }).range(a, b)),
    allRows<Row>((a, b) => admin.from("salary_cash_payments").select("id, kind, month, amount, status").eq("employee_id", id).order("id").range(a, b)),
    allRows<Row>((a, b) => admin.from("salary_cash_days").select("month, attendance_days, absent_days, saved_at").eq("employee_id", id).order("month").range(a, b)),
    allRows<{ id: string }>((a, b) => admin.from("salary_batches").select("id").not("sent_at", "is", null).order("id").range(a, b)),
    loadAdvanceStandings(admin, id),
  ]);
  if (emp.error) throw new Error(emp.error.message);
  if (!emp.data) return null;
  return { e: mapEmployee(emp.data as Row), rows, cash, aside, sent: new Set(batches.map((b) => String(b.id))), standing: standings.get(id) ?? NO_ADVANCE };
}

/** For the Pay box. `every` adds all their older months. */
export function payInfoOf({ e, rows, cash, aside, sent, standing }: PersonBook, every = false): PayInfo {
  const pick = payMonths();
  const live = cash.filter((c) => c.kind === "salary" && (c.status === "pending" || c.status === "confirmed"));
  const ymOf = (r: Row) => String(r.month).slice(0, 7);
  const list = [...new Set([...pick, ...(every ? [...rows, ...live].map(ymOf) : [])])].sort().reverse();
  const months = list.map((ym) => monthOf(e, ym, rows.find((r) => ymOf(r) === ym), live.filter((c) => ymOf(c) === ym), sent, aside.find((r) => ymOf(r) === ym)));

  const first = usualMonth();
  const order = [first, ...pick.filter((m) => m !== first)].map((m) => months.find((x) => x.month === m)!);
  return {
    who: whoOf(e), seen: cash.length, advanceDue: advanceDue(standing), months,
    advanceOpen: Object.fromEntries(months.map((m) => [m.month, advanceOpenTo(standing, m.advance)])),
    start: (order.find((m) => m.state === "open" && (!m.known || m.left > 0)) ?? order.find((m) => m.state === "open") ?? order[0]).month,
  };
}
