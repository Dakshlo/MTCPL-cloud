"use client";

/**
 * One employee's own page.
 *
 * Daksh, Dec 2026: "inside it will show employee profile, means all info,
 * and on that page they can add advance … and a timeline like in Finance we
 * have for bills … a separate timeline for advance if applicable."
 *
 * It also stands in for the old Records page: every month's salary, PF and
 * ESI of this person, with totals.
 */

import { useEffect, useState, useTransition } from "react";
import { FinanceLoadingOverlay } from "@/components/finance-loading-overlay";
import { deleteSalaryEmployeeAction, cancelAdvanceAction, giveAdvanceAction, toggleSalaryEmployeeAction, upsertSalaryEmployeeAction } from "./actions";
import { EmployeeSheet } from "./employee-sheet";
import { IdCard, PhotoButton, type Qr } from "./id-card";
import { btnGhost, btnPrimary } from "./salary-client";
import { dayLong, daysText, inr, monthLabel, stamp, todayIst } from "./salary-format";
import { Confirm, Refusal, RowMenu, SalaryStyles, Veil, Who, useWayBack } from "./_ui/salary-parts";
import type { Advance, Person, PersonEvent, PersonMonth } from "./salary-types";

export function PersonView({ person, qr, organizations, designations, isBoss, from, toast }: {
  person: Person; qr: Qr; organizations: string[]; designations: string[]; isBoss: boolean;
  from: { month: string; batch: string } | null; toast?: string;
}) {
  const { employee: e, months, advances, events } = person;
  const [busy, startBusy] = useTransition();
  const [busyLabel, setBusyLabel] = useState("");
  const [box, setBox] = useState<"edit" | "advance" | "delete" | null>(null);
  const [wrong, setWrong] = useState<Advance | null>(null);
  const [reason, setReason] = useState("");
  const [whole, setWhole] = useState(false);
  const [line, setLine] = useState<"all" | "advance">("all");

  const act = (label: string, action: (fd: FormData) => Promise<void>, fields: Record<string, string> | FormData) => {
    const fd = fields instanceof FormData ? fields : new FormData();
    if (!(fields instanceof FormData)) for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fd.set("return_employee", e.id);
    if (from) { fd.set("return_month", from.month); fd.set("return_batch", from.batch); }
    setBusyLabel(label);
    startBusy(async () => { await action(fd); });
  };

  const back = from
    ? { href: `/salary/pay?month=${from.month}&batch=${from.batch}`, text: `Pay salary, ${monthLabel(from.month)}` }
    : { href: `/salary${e.organization ? `?unit=${encodeURIComponent(e.organization)}` : ""}`, text: e.organization ?? "Employees" };

  const goBack = useWayBack(e.id, back.href);

  const book = advanceBook(advances, months);
  const onAdvances = line === "advance" && book.lines.length > 0;
  /** Undo for one advance, for as long as this person may. It never offers
   *  what the server would refuse: once cut from a salary it stays. */
  const undo = (a: Advance | undefined) => a?.cancelUntil && a.amount <= book.free
    ? <UndoAdvance until={a.cancelUntil} onPress={() => { setReason(""); setWrong(a); }} /> : null;
  const paid = months.filter((m) => m.status === "paid");
  const sum = (of: (m: PersonMonth) => number) => paid.reduce((a, m) => a + of(m), 0);
  const daily = e.salaryType === "variable";
  const count = onAdvances ? book.lines.length : events.length;
  const show = <X,>(list: X[]) => (whole ? list : list.slice(0, FEW));
  const pick = (to: "all" | "advance") => { setLine(to); setWhole(false); };

  return (
    <div>
      <SalaryStyles />
      <PersonStyles />
      <FinanceLoadingOverlay show={busy} label={busyLabel} />

      <button type="button" className="sl-back" onClick={goBack}>← {back.text}</button>

      <header className="sp-head">
        <PhotoButton id={e.id} name={e.name} url={person.photoUrl} />
        <div className="sp-id">
          <h1>{e.name}{!e.isActive && <i className="sl-tag">Inactive</i>}</h1>
          <p>{[e.designation, e.organization, `ID ${e.code}`].filter(Boolean).join("  ·  ")}</p>
          {e.fatherName && <p>Father / husband: <b>{e.fatherName}</b></p>}
        </div>
        <div className="sp-acts">
          <button type="button" style={btnGhost} onClick={() => setBox("edit")}>Edit details</button>
          <button type="button" style={btnPrimary} onClick={() => setBox("advance")}>Give advance</button>
          <RowMenu
            name={e.name}
            items={[
              { label: e.isActive ? "Deactivate" : "Activate again", run: () => act(e.isActive ? "Deactivating…" : "Activating…", toggleSalaryEmployeeAction, { id: e.id, active: e.isActive ? "0" : "1" }) },
              ...(isBoss ? [{ label: "Delete…", danger: true, run: () => setBox("delete") }] : []),
            ]}
          />
        </div>
      </header>

      <Refusal toast={toast} />

      <div className="sl-wrap">
        <div className="sp-grid">
          <div className="sp-col">
            {book.due > 0 && (
              <section className="sp-box">
                <h2>Advance</h2>
                <p className="sp-due"><b className="sl-wait">{inr(book.due)} still to be cut</b>
                  {inr(book.given)} given in all, {inr(book.cut)} cut from salary so far.</p>
                {book.planned.map((m) => <p key={m.id} className="sp-soon">{inr(m.advance)} will be cut when {monthLabel(m.month)} salary is paid.</p>)}
              </section>
            )}

            <section className="sp-box">
              <h2>Details</h2>
              <dl className="sp-facts">
                {fact("Salary", daily ? `${inr(e.dailySalary ?? 0)} per day` : `${inr(e.monthlySalary)} per month, fixed`, daily ? !e.dailySalary : !e.monthlySalary)}
                {fact("Unit", e.organization)}
                {fact("Designation", e.designation)}
                {fact("Joined on", dayLong(e.joinedOn))}
                {fact("Phone", e.phone)}
                {fact("Emergency phone", e.emergencyPhone)}
                {fact("Aadhaar", e.aadhaar)}
                {fact("Blood group", e.bloodGroup)}
                {fact("Bank account", e.accountNumber)}
                {fact("Bank and IFSC", [e.bankName, e.ifsc].filter(Boolean).join(", "))}
                {e.beneficiaryName ? fact("Name in the bank", e.beneficiaryName) : null}
                {e.minWageRate != null ? fact("Minimum wage", `${inr(e.minWageRate)} per month`) : null}
                {fact("PF", e.pfEnabled ? `${e.pfPercent}% cut${e.uan ? `, UAN ${e.uan}` : ", UAN not entered"}` : "Not cut")}
                {fact("ESI", e.esiEnabled ? `${e.esiPercent}% cut${e.esiNumber ? `, no. ${e.esiNumber}` : ", number not entered"}` : "Not cut")}
                {fact("TDS", e.tdsEnabled ? `${e.tdsPercent}% cut` : "Not cut")}
                {e.notes ? fact("Notes", e.notes) : null}
              </dl>
            </section>

            <section className="sp-box">
              <h2>Salary, month by month</h2>
              {months.length === 0 ? <p className="sp-none">No salary yet. It appears here once this person is in a month&apos;s batch on Pay salary.</p> : (
                <div className="sp-months">
                  <table>
                    <thead><tr><th>Month</th><th className="r">{daily ? "Days" : "Absent"}</th><th className="r">Earned</th><th className="r">PF</th><th className="r">ESI</th><th className="r">Advance cut</th><th className="r">Other</th><th className="r">Paid</th></tr></thead>
                    <tbody>
                      {months.map((m) => {
                        const other = m.overtime + m.bonus - m.otherCut - m.tds - m.cashPaid;
                        return (
                          <tr key={m.id} className={m.status === "paid" ? undefined : "soon"}>
                            <td><b>{monthLabel(m.month)}</b><small>{m.status === "paid" ? `Paid on ${dayLong(m.paidAt)}` : "Not paid yet"}</small></td>
                            <td className="r">{(daily ? m.days : m.absent) ?? "–"}</td>
                            <td className="r">{fig(m.gross)}</td><td className="r">{fig(m.pf)}</td><td className="r">{fig(m.esi)}</td>
                            <td className="r">{fig(m.advance)}</td>
                            <td className="r">{other ? `${other > 0 ? "+" : "−"}${fig(Math.abs(other))}` : "–"}{!!m.tds && <small>TDS {fig(m.tds)}</small>}{!!m.cashPaid && <small>Paid in cash {fig(m.cashPaid)}</small>}</td>
                            <td className="r"><b>{fig(m.net)}</b></td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {paid.length > 0 && (
                      <tfoot><tr>
                        <td colSpan={2}>Paid in {paid.length === 1 ? "1 month" : `${paid.length} months`}</td>
                        <td className="r">{fig(sum((m) => m.gross))}</td><td className="r">{fig(sum((m) => m.pf))}</td><td className="r">{fig(sum((m) => m.esi))}</td>
                        <td className="r">{fig(sum((m) => m.advance))}</td><td /><td className="r">{fig(sum((m) => m.net))}</td>
                      </tr></tfoot>
                    )}
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="sp-box">
            {book.lines.length === 0 ? <h2>Timeline</h2> : (
              <div className="sp-switch" role="tablist" aria-label="Timeline">
                <button type="button" role="tab" aria-selected={!onAdvances} onClick={() => pick("all")}>Timeline</button>
                <button type="button" role="tab" aria-selected={onAdvances} onClick={() => pick("advance")}>Advance</button>
              </div>
            )}
            <div className={whole ? "sp-scroll" : undefined} tabIndex={whole ? 0 : undefined}>
              {onAdvances ? (
                <ol className="sp-line">
                  {show(book.lines).map((l) => (
                    <li key={l.id} className={l.tone}>
                      <div><b className={l.gone ? "gone" : undefined}>{l.title}</b><em>{l.gone ? "" : `Balance ${inr(l.balance)}`}</em></div>
                      {l.lines.map((x) => <span key={x}>{x}</span>)}
                      <small>{[stamp(l.at), l.by].filter(Boolean).join(" · ")}{undo(l.advance)}</small>
                    </li>
                  ))}
                </ol>
              ) : (
                <ol className="sp-line">
                  {show(events).map((x) => (
                    <li key={x.id} className={x.tone}>
                      <b>{x.title}</b>
                      {x.lines.map((l) => <span key={l}>{l}</span>)}
                      <small>{[stamp(x.at), x.by].filter(Boolean).join(" · ")}{undo(advances.find((a) => x.id === `adv-${a.id}`))}</small>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            {count > FEW && (
              <button type="button" className="sp-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>
                {whole ? "Show less" : `Show all ${count}`}
              </button>
            )}
          </section>
        </div>
      </div>

      <IdCard employee={e} photoUrl={person.photoUrl} qr={qr} onDetails={() => setBox("edit")} />

      {box === "edit" && (
        <EmployeeSheet
          emp={e} organizations={organizations} designations={designations} onClose={() => setBox(null)}
          onSave={(fd) => { setBox(null); act("Saving…", upsertSalaryEmployeeAction, fd); }}
        />
      )}
      {box === "advance" && (
        <GiveAdvance person={person} due={book.due} onClose={() => setBox(null)} onSave={(fd) => { setBox(null); act("Saving…", giveAdvanceAction, fd); }} />
      )}
      {box === "delete" && (
        <Confirm
          title={`Delete ${e.name}?`} yes="Delete" danger onClose={() => setBox(null)}
          onYes={() => {
            setBox(null);
            act("Deleting…", deleteSalaryEmployeeAction, { id: e.id, return_unit: e.organization ?? "" });
          }}
        >
          <p>{[e.fatherName && `Father / husband: ${e.fatherName}`, e.designation, e.organization].filter(Boolean).join(" · ")}</p>
          <p>All of this person&apos;s salary and advance records are deleted too, and this cannot be undone. If they have only left, use Deactivate instead.</p>
        </Confirm>
      )}
      {wrong && (
        <Confirm
          title={`Cancel the advance of ${inr(wrong.amount)}?`} yes="Cancel this advance" no="Keep it" danger off={!reason.trim()} onClose={() => setWrong(null)}
          onYes={() => { const id = wrong.id; setWrong(null); act("Cancelling…", cancelAdvanceAction, { id, reason }); }}
        >
          <p>Only if it was entered by mistake. It stays on the timeline, crossed out, and is no longer cut from salary.</p>
          <div className="sl-form"><label className="wide">Reason<input autoFocus maxLength={300} value={reason} onChange={(ev) => setReason(ev.target.value)} /></label></div>
        </Confirm>
      )}
    </div>
  );
}

/** The timeline shows this many. The rest scroll inside the box: however long
 *  somebody has worked here, it must not push the ID card down the page. */
export const FEW = 5;

export const fig = (n: number) => (n ? n.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "–");

/** One line of the details. What is not known is said, not left out. */
export function fact(label: string, value: string | null | undefined, missing = !value) {
  return <div key={label}><dt>{label}</dt><dd>{missing ? <span className="sl-none">Not entered</span> : value}</dd></div>;
}

/* ── Advances ──────────────────────────────────────────────────────── */

type BookLine = { id: string; at: string; tone: PersonEvent["tone"]; title: string; lines: string[]; by: string | null; balance: number; gone?: boolean; advance?: Advance };

/** Given and cut, in the order it happened, with the balance after each. */
export function advanceBook(advances: Advance[], months: PersonMonth[]) {
  const today = (a: Advance) => todayIst(new Date(a.createdAt).getTime()) === a.givenOn;
  const lines: BookLine[] = [
    ...advances.map((a): BookLine => ({
      id: a.id, at: a.createdAt, tone: a.cancelledAt ? "bad" : "money", title: `${inr(a.amount)} given`, balance: a.cancelledAt ? 0 : a.amount, by: a.by, gone: !!a.cancelledAt, advance: a,
      lines: [
        [a.method === "bank" ? "By bank" : "In cash", today(a) ? "" : `on ${dayLong(a.givenOn)}`].filter(Boolean).join(", "), a.note ?? "",
        a.cancelledAt ? `Cancelled on ${stamp(a.cancelledAt)}${a.cancelledBy ? ` by ${a.cancelledBy}` : ""}: ${a.cancelReason ?? ""}` : "",
      ].filter(Boolean),
    })),
    ...months.filter((m) => m.status === "paid" && m.advance > 0).map((m): BookLine => ({
      id: m.id, at: m.paidAt ?? "", tone: "good", title: `${inr(m.advance)} cut from salary`, balance: -m.advance, by: m.paidBy, lines: [`${monthLabel(m.month)} salary`],
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  let run = 0;
  for (const l of lines) { run = Math.round((run + l.balance) * 100) / 100; l.balance = run; }
  const live = advances.filter((a) => !a.cancelledAt);
  const given = live.reduce((x, a) => x + a.amount, 0);
  const cut = months.reduce((x, m) => x + (m.status === "paid" ? m.advance : 0), 0);
  const planned = months.filter((m) => m.status === "draft" && m.advance > 0);
  const due = Math.round((given - cut) * 100) / 100;
  return { lines: lines.reverse(), given, cut, due, planned, free: Math.round((due - planned.reduce((x, m) => x + m.advance, 0)) * 100) / 100 };
}

function GiveAdvance({ person, due, onSave, onClose }: { person: Person; due: number; onSave: (fd: FormData) => void; onClose: () => void }) {
  const e = person.employee;
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "bank">("cash");
  const n = Number(amount.replace(/,/g, "")) || 0;
  return (
    <Veil>
      <form className="sl-sheet" style={{ width: "min(500px, 100%)" }} role="dialog" aria-modal="true" aria-label={`Give advance to ${e.name}`} autoComplete="off" onSubmit={(ev) => { ev.preventDefault(); if (n > 0) onSave(new FormData(ev.currentTarget)); }}>
        <Who doing="Advance given to" name={e.name} father={e.fatherName} facts={[e.organization, e.designation]} />
        <div className="sl-sheet-body">
          <input type="hidden" name="method" value={method} />
          <div className="sl-form">
            <label>Amount ₹<input name="amount" className="sl-big" inputMode="decimal" autoFocus value={amount} onChange={(ev) => setAmount(ev.target.value)} /></label>
            <label>Given on<input type="date" name="given_on" required max={todayIst()} defaultValue={todayIst()} style={{ minHeight: 52 }} /></label>
            <div className="sl-either wide" role="radiogroup" aria-label="How it was given">
              <button type="button" role="radio" aria-checked={method === "cash"} onClick={() => setMethod("cash")}><b>Cash</b></button>
              <button type="button" role="radio" aria-checked={method === "bank"} onClick={() => setMethod("bank")}><b>Bank</b></button>
            </div>
            <label className="wide">Note (what it was for)<input name="note" maxLength={300} /></label>
          </div>
          {due > 0 && (
            <div className="sl-sum">
              <div><span>Still to be cut from before</span><span>{inr(due)}</span></div>
              <div><span>With this one</span><span>{inr(due + n)}</span></div>
            </div>
          )}
          <p style={{ margin: "12px 0 0", fontSize: 12.5, color: "var(--muted)" }}>This only records it. No money is sent. You choose how much to cut each month on Pay salary.</p>
        </div>
        <footer>
          <span />
          <button type="button" onClick={onClose} style={btnGhost}>Cancel</button>
          <button type="submit" disabled={!(n > 0)} style={{ ...btnPrimary, opacity: n > 0 ? 1 : 0.5 }}>Add advance</button>
        </footer>
      </form>
    </Veil>
  );
}

/** Goes away by itself when the time is up, on a page left open too. */
function UndoAdvance({ until, onPress }: { until: string; onPress: () => void }) {
  const left = () => (until === "always" ? Infinity : new Date(until).getTime() - Date.now());
  const [ms, setMs] = useState<number | null>(null);
  useEffect(() => {
    setMs(left());
    if (until === "always") return;
    const t = setInterval(() => setMs(left()), 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [until]);
  if (ms == null || ms <= 0) return null;
  const min = Math.ceil(ms / 60_000);
  return <button type="button" onClick={onPress}>Entered by mistake?{until !== "always" && ` ${min} ${min === 1 ? "minute" : "minutes"} left`}</button>;
}

export function PersonStyles() {
  return (
    <style>{`
.sp-head { display: flex; align-items: center; flex-wrap: wrap; gap: 14px 20px; margin: 4px 0 20px; }
.sp-id { flex: 1 1 260px; min-width: 0; }
.sp-id h1 { margin: 0 0 3px; font-size: 26px; font-weight: 800; letter-spacing: -.02em; line-height: 1.2; overflow-wrap: anywhere; }
.sp-id h1 .sl-tag { margin: 0 0 0 10px; vertical-align: middle; letter-spacing: 0; }
.sp-id p { margin: 2px 0 0; font-size: 13.5px; color: var(--muted); }
.sp-id p b { color: var(--text); }
.sp-acts { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; }
.sp-grid { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 18px; align-items: start; }
.sp-col { display: grid; gap: 18px; min-width: 0; }
.sp-box { min-width: 0; padding: 18px 20px 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.sp-box h2 { margin: 0 0 13px; font-size: 15px; font-weight: 800; }
.sp-none { margin: 0; font-size: 13px; color: var(--muted); }
.sp-due { margin: 0 0 4px; font-size: 13px; color: var(--muted); }
.sp-due b { display: block; margin-bottom: 2px; font-size: 25px; font-weight: 800; letter-spacing: -.015em; }
.sp-soon { margin: 8px 0 0; padding: 8px 12px; border-radius: 8px; background: var(--gold-subtle); font-size: 13px; font-weight: 600; }
.sp-switch { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; margin: 0 0 17px; padding: 3px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); }
.sp-switch button { padding: 8px 6px; border: none; border-radius: 7px; background: none; cursor: pointer; font: inherit; font-size: 13.5px; font-weight: 700; color: var(--muted); }
.sp-switch button[aria-selected="true"] { background: var(--surface); color: var(--text); box-shadow: var(--shadow); }

.sp-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 0 28px; margin: 0; }
.sp-facts > div { display: grid; grid-template-columns: 122px minmax(0, 1fr); gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--border-light); font-size: 13px; }
.sp-facts dt { color: var(--muted); }
.sp-facts dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }

.sp-months { overflow-x: auto; margin: 0 -20px -20px; }
.sp-months table { width: 100%; min-width: 640px; border-collapse: collapse; }
.sp-months th { padding: 8px 9px; text-align: left; white-space: nowrap; font-size: 11.5px; font-weight: 700; color: var(--muted); border-bottom: 1px solid var(--border); }
.sp-months td { padding: 10px 9px; font-size: 13px; vertical-align: top; border-bottom: 1px solid var(--border-light); }
.sp-months th:first-child, .sp-months td:first-child { padding-left: 20px; }
.sp-months th:last-child, .sp-months td:last-child { padding-right: 20px; }
.sp-months .r { text-align: right; font-variant-numeric: tabular-nums; }
.sp-months small { display: block; margin-top: 1px; font-size: 11.5px; color: var(--muted); }
.sp-months .soon td { color: var(--muted); }
.sp-months tfoot td { border-bottom: none; background: var(--bg); font-weight: 800; }

/* Finance's bill timeline: a thread with a dot for each thing that happened. */
.sp-line { position: relative; margin: 0; padding: 0; list-style: none; }
.sp-line::before { content: ""; position: absolute; left: 6px; top: 8px; bottom: 8px; width: 1.5px; background: var(--border); }
.sp-line:has(li:only-child)::before { display: none; }
.sp-line li { position: relative; padding: 0 0 17px 25px; font-size: 13px; }
.sp-line li:last-child { padding-bottom: 0; }
.sp-line li::before { content: ""; position: absolute; left: 0; top: 3px; width: 13px; height: 13px; border-radius: 50%; border: 2px solid var(--surface); background: var(--muted-light); }
.sp-line li.good::before { background: #16a34a; }
.sp-line li.money::before { background: var(--gold); }
.sp-line li.bad::before { background: #dc2626; }
.sp-line div { display: flex; justify-content: space-between; gap: 12px; }
.sp-line b { font-weight: 700; overflow-wrap: anywhere; }
.sp-line b.gone { text-decoration: line-through; color: var(--muted); }
.sp-line em { font-style: normal; font-size: 12.5px; font-weight: 600; color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.sp-line span { display: block; font-size: 12.5px; overflow-wrap: anywhere; }
.sp-line small { display: block; margin-top: 1px; font-size: 11.5px; color: var(--muted); }
.sp-line small button { margin-left: 9px; padding: 0; border: none; background: none; cursor: pointer; font: inherit; font-weight: 700; color: var(--muted); text-decoration: underline; text-underline-offset: 2px; }
.sp-scroll { max-height: min(440px, 70vh); margin-right: -12px; padding-right: 12px; overflow-y: auto; }
.sp-more { width: 100%; margin-top: 14px; padding: 9px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); cursor: pointer; font: inherit; font-size: 13px; font-weight: 700; color: var(--gold-dark); }
@container (max-width: 940px) { .sp-grid { grid-template-columns: minmax(0, 1fr); } }
@container (max-width: 620px) { .sp-facts { grid-template-columns: minmax(0, 1fr); } .sp-box { padding: 15px 15px 17px; } .sp-months { margin: 0 -15px -17px; } }
`}</style>
  );
}
