"use client";

/**
 * Cash given to one employee, as salary or as an advance. Opened from the
 * list, from their page, and from "Pay" on the ledger's Office card.
 *
 * It asks the server how things stand each time it opens, so what it says is
 * left is never what was left when the page was loaded.
 */

import { useEffect, useMemo, useState } from "react";
import { daysInSalaryMonth, earnedSalary } from "@/lib/salary-permissions";
import { btnGhost, btnPrimary } from "../../salary/salary-client";
import { inr, monthLabel } from "../../salary/salary-format";
import { Veil, Who } from "../../salary/_ui/salary-parts";
import { payeesAction, payInfoAction } from "./actions";
import type { CashMonth, PayInfo } from "./types";

export type Payee = { id: string; name: string; fatherName: string | null; organization: string | null; designation: string | null };
export type PayStart = { kind?: "salary" | "advance"; month?: string; amount?: string; note?: string; /** Opened to cut the advance: fill in as much of it as the pay covers. */ cut?: boolean };

const toNum = (v: string) => Math.round((Number(v.replace(/,/g, "")) || 0) * 100) / 100;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function PaySheet({ who, start = {}, boss, onPay, onClose }: {
  who: Payee; start?: PayStart; boss: boolean; onPay: (fd: FormData) => void; onClose: () => void;
}) {
  const [info, setInfo] = useState<PayInfo | null | "gone" | "error">(null);
  useEffect(() => {
    let on = true;
    payInfoAction(who.id).then((i) => on && setInfo(i ?? "gone"), () => on && setInfo("error"));
    return () => { on = false; };
  }, [who.id]);
  const ready = info && typeof info === "object" ? info : null;
  return (
    <Veil>
      {ready ? <PayForm info={ready} start={start} boss={boss} onPay={onPay} onClose={onClose} /> : (
        <div className="sl-sheet" style={{ width: "min(520px, 100%)" }} role="dialog" aria-modal="true" aria-label={`Pay ${who.name}`}>
          <Who doing="Pay in cash" name={who.name} father={who.fatherName} facts={[who.organization, who.designation]} />
          <div className="sl-sheet-body" style={{ minHeight: 260 }}>
            <p className="sl-found">{info === "error" ? "Could not load. Check the connection and open it again." : info === "gone" ? "This employee is no longer here." : "Checking what is left to pay…"}</p>
          </div>
          <footer><span /><button type="button" onClick={onClose} style={btnGhost}>Close</button></footer>
        </div>
      )}
    </Veil>
  );
}

function PayForm({ info, start, boss, onPay, onClose }: { info: PayInfo; start: PayStart; boss: boolean; onPay: (fd: FormData) => void; onClose: () => void }) {
  const { who } = info;
  const daily = who.salaryType === "variable";
  const [kind, setKind] = useState<"salary" | "advance">(start.kind ?? "salary");
  const [ym, setYm] = useState(info.months.some((m) => m.month === start.month) ? start.month! : info.start);
  const m = info.months.find((x) => x.month === ym)!;
  const [amount, setAmount] = useState(start.amount ?? "");
  // Only for a month settled in cash. Kept per month: turning to another
  // month and back must not carry its days along.
  const [typed, setTyped] = useState<Record<string, { days?: string; cut?: string }>>(() => {
    const most = start.cut && m.mine && m.known ? Math.min(info.advanceOpen[ym] ?? 0, r2(m.left + m.advance)) : 0;
    return most > 0 ? { [ym]: { cut: String(most) } } : {};
  });
  const t = typed[ym] ?? {};
  const put = (x: { days?: string; cut?: string }) => setTyped((p) => ({ ...p, [ym]: { ...p[ym], ...x } }));

  const salary = kind === "salary";
  const open = m.state === "open";
  const askDays = m.mine && daily;
  const canCut = info.advanceOpen[ym] ?? 0;
  const askCut = m.mine && canCut > 0;
  const days = askDays ? (t.days ?? (m.days == null ? "" : String(m.days))) : "";
  const daysN = days.trim() === "" ? null : Number(days);
  const max = daysInSalaryMonth(ym);
  const daysBad = daysN != null && !(daysN >= 0 && daysN <= max);
  const known = askDays ? daysN != null && !daysBad : m.known;
  const earned = askDays
    ? earnedSalary({ monthlySalary: 0, dailySalary: who.rate, salaryType: "variable", attendanceDays: daysBad ? null : daysN, absentDays: null, monthKey: ym })
    : m.earned;
  const cut = askCut ? toNum(t.cut ?? (m.advance ? String(m.advance) : "")) : m.advance;
  const left = r2(m.left - m.earned + earned + m.advance - cut);

  const n = toNum(amount);
  const changed = m.mine && ((askDays && !daysBad && daysN !== m.days) || cut !== m.advance);
  const bad = !salary ? ""
    : !open ? (m.state === "sent" ? `${monthLabel(ym)} salary is already on its way through the bank. Choose another month, or give an advance.` : `${monthLabel(ym)} is already paid. Choose another month, or give an advance.`)
    : daysBad ? `${monthLabel(ym)} has ${max} days.`
    : askCut && (cut < 0 || cut > canCut) ? `Only ${inr(canCut)} of advance is left to cut.`
    : askCut && cut !== m.advance && !known ? "Enter the days first, then cut the advance."
    : askCut && known && cut > earned ? `The advance to cut is more than the pay of ${inr(earned)}.`
    : known && n > 0 && n > left ? `Only ${inr(Math.max(0, left))} is left of ${monthLabel(ym)} salary. Give the rest as an advance.` : "";
  const can = !bad && (n > 0 || (salary && changed));

  const line = (label: string, v: number, sign = "") => (v ? <div><span>{label}</span><span>{sign}{inr(v)}</span></div> : null);
  const quick = (label: string, v: number) => <button type="button" aria-pressed={n === v} onClick={() => setAmount(String(v))}>{label}</button>;

  return (
    <form
      className="sl-sheet" style={{ width: "min(520px, 100%)" }} role="dialog" aria-modal="true" aria-label={`Pay ${who.name}`} autoComplete="off"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (!can) return;
        const fd = new FormData(ev.currentTarget);
        if (salary && askDays) fd.set("days", days);
        if (salary && askCut && known) fd.set("advance_cut", String(cut));
        onPay(fd);
      }}
    >
      <Who doing="Pay in cash, from Office" name={who.name} father={who.fatherName} facts={[who.organization, who.designation, `${inr(who.rate)} ${daily ? "per day" : "per month"}`]} />
      <div className="sl-sheet-body">
        <input type="hidden" name="employee_id" value={who.id} />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="seen" value={info.seen} />
        <div className="sl-form">
          <div className="sl-either wide" role="radiogroup" aria-label="What it is for">
            <button type="button" role="radio" aria-checked={salary} onClick={() => setKind("salary")}><b>Salary</b>Counts as paid for a month</button>
            <button type="button" role="radio" aria-checked={!salary} onClick={() => setKind("advance")}><b>Advance</b>{info.advanceDue > 0 ? `${inr(info.advanceDue)} still to be cut` : "Cut from a later salary"}</button>
          </div>
          {salary && (
            <label className={askDays ? undefined : "wide"}>Month
              <select name="month" value={ym} onChange={(e) => setYm(e.target.value)}>
                {info.months.map((x) => <option key={x.month} value={x.month}>{monthLabel(x.month)}{x.state === "paid" ? ", paid" : x.state === "sent" ? ", in the bank's batch" : ""}</option>)}
              </select>
            </label>
          )}
          {salary && askDays && <label>Days worked<input inputMode="decimal" value={days} disabled={!open} onChange={(e) => put({ days: e.target.value })} /></label>}
          {salary && askCut && open && <label className="wide">Advance to cut ₹ ({inr(canCut)} left)<input inputMode="decimal" value={t.cut ?? (m.advance ? String(m.advance) : "")} onChange={(e) => put({ cut: e.target.value })} /></label>}
          <label className="wide">Cash given now ₹<input name="amount" className="sl-big" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        </div>
        {salary && open && known && left > 0 && (
          <div className="sl-quick">{quick(`All that is left, ${inr(left)}`, left)}{left > 1 && quick(`Half, ${inr(Math.round(left / 2))}`, Math.round(left / 2))}</div>
        )}
        <div className="sl-form" style={{ marginTop: 14 }}><label className="wide">Note (optional)<input name="note" maxLength={200} defaultValue={start.note ?? ""} /></label></div>
        {bad && <p className="sl-bad" style={{ margin: "12px 0 0", fontSize: 13 }}>{bad}</p>}
        <div className="sl-sum">
          {salary ? <>
            <div><span>Salary for {monthLabel(ym)}</span><span>{known ? inr(earned) : "Days not entered yet"}</span></div>
            {line("PF, ESI and TDS", m.cuts, "− ")}
            {line("Overtime, bonus and other cuts", Math.abs(m.other), m.other < 0 ? "− " : "+ ")}
            {line("Advance cut", cut, "− ")}
            {line("Already paid in cash", m.cash, "− ")}
            {line("Waiting for approval", m.waiting, "− ")}
            {open && line("Now", n, "− ")}
            {open && known && <div><span>{m.mine ? "Left to pay" : "Left for the bank"}</span><span>{inr(bad ? Math.max(0, r2(left - n)) : r2(left - n))}</span></div>}
            {m.state === "paid" && line("Paid by bank", m.bank, "− ")}
          </> : <>
            <div><span>Advance still to be cut</span><span>{inr(info.advanceDue)}</span></div>
            <div><span>With this one</span><span>{inr(r2(info.advanceDue + n))}</span></div>
          </>}
        </div>
      </div>
      <footer>
        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{boss ? "" : "Counts once the owner approves it."}</span>
        <button type="button" onClick={onClose} style={btnGhost}>Cancel</button>
        <button type="submit" disabled={!can} style={{ ...btnPrimary, opacity: can ? 1 : 0.5 }}>{n > 0 ? `${salary ? "Pay" : "Give"} ${inr(n)}` : changed && salary ? "Save" : salary ? "Pay" : "Give advance"}</button>
      </footer>
    </form>
  );
}

/** On the ledger: whom to pay. Names come when it opens, because the ledger
 *  itself is read again every five seconds. */
export function PayeePicker({ onPick, onClose }: { onPick: (p: Payee) => void; onClose: () => void }) {
  const [all, setAll] = useState<Payee[] | null>(null);
  const [err, setErr] = useState(false);
  const [q, setQ] = useState("");
  useEffect(() => { payeesAction().then(setAll, () => setErr(true)); }, []);
  const needle = q.trim().toLowerCase();
  const hits = useMemo(() => (all ?? []).filter((p) => !needle || [p.name, p.fatherName, p.organization, p.designation].some((v) => (v ?? "").toLowerCase().includes(needle))), [all, needle]);
  return (
    <Veil onMouseDown={onClose}>
      <div className="sl-sheet" style={{ width: "min(520px, 100%)", height: "min(640px, calc(100vh - 32px))" }} role="dialog" aria-modal="true" aria-label="Which employee" onMouseDown={(e) => e.stopPropagation()}>
        <header><h2>Which employee?</h2><p>Type a few letters of the name.</p></header>
        <div className="sl-sheet-body">
          <div className="sl-search" style={{ maxWidth: "none", marginBottom: 8 }}>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, father, unit…" aria-label="Search an employee" onKeyDown={(e) => { if (e.key === "Enter" && hits.length === 1) onPick(hits[0]); }} />
          </div>
          {!all ? <p className="sl-found">{err ? "Could not load. Check the connection and open it again." : "Loading names…"}</p>
            : hits.length === 0 ? <p className="sl-found">Nobody matches &ldquo;{q}&rdquo;. Add them on Cash Employees first.</p>
            : hits.map((p) => (
              <button key={p.id} type="button" className="sl-payee" onClick={() => onPick(p)}>
                <b>{p.name}</b><small>{[p.fatherName, p.designation, p.organization].filter(Boolean).join(" · ")}</small>
              </button>
            ))}
        </div>
        <footer><span /><button type="button" onClick={onClose} style={btnGhost}>Cancel</button></footer>
      </div>
    </Veil>
  );
}

/** What is left of a month, in a few words, and how it should look. */
export function standingOf(m: CashMonth): { text: string; tone: string; small: string } {
  const wait = m.waiting ? `${inr(m.waiting)} waiting for approval` : "";
  if (m.state === "paid") return { text: "Paid", tone: "sl-ok", small: m.bank ? `${inr(m.bank)} by bank` : "" };
  if (!m.known) return { text: "–", tone: "sl-none", small: wait || (m.mine ? "Enter the days" : "Days not entered yet") };
  if (m.left < 0) return { text: `${inr(-m.left)} extra`, tone: "sl-bad", small: wait || "Paid more than earned" };
  // Whole in cash: the bank has nothing to add, whatever step its batch is at.
  if (m.state === "sent") return m.left === 0 && m.cash > 0 ? { text: "Paid", tone: "sl-ok", small: "" } : { text: inr(m.left), tone: "", small: "In the bank's batch" };
  return { text: inr(m.left), tone: "", small: wait || (m.mine ? "" : "For the bank") };
}
