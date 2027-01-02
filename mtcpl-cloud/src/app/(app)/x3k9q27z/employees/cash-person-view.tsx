"use client";

/**
 * One person's page on the cash side. The same page as in Employees, less
 * what belongs to the office (bank, PF, ID card) and with the cash in it.
 */

import { useState, useTransition } from "react";
import Link from "next/link";
import { FinanceLoadingOverlay } from "@/components/finance-loading-overlay";
import { advanceBook, fact, FEW, fig, PersonStyles } from "../../salary/person-view";
import { btnGhost, btnPrimary } from "../../salary/salary-client";
import { inr, monthLabel, stamp } from "../../salary/salary-format";
import { Confirm, Refusal, RowMenu, SalaryStyles, useWayBack } from "../../salary/_ui/salary-parts";
import type { Advance, CashPayment, PersonEvent, PersonMonth } from "../../salary/salary-types";
import { addToEmployeesAction, cancelCashPaymentAction, cashExtraAction, deleteCashEmployeeAction, payEmployeeAction, saveCashEmployeeAction, toggleCashEmployeeAction } from "./actions";
import { CashEmployeeSheet } from "./cash-sheet";
import { AskCash } from "./cash-view";
import { PaySheet, standingOf, type PayStart } from "./pay-sheet";
import type { CashMonth, CashWho, PayInfo } from "./types";

const HOME = "/x3k9q27z/employees";

export function CashPersonView({ info, salaryMonths, advances, cash, events, photoUrl, everyone, organizations, designations, boss, toast }: {
  info: PayInfo; salaryMonths: PersonMonth[]; advances: Advance[]; cash: CashPayment[]; events: PersonEvent[]; photoUrl: string | null;
  everyone: Array<Pick<CashWho, "id" | "name" | "fatherName" | "organization">>;
  organizations: string[]; designations: string[]; boss: boolean; toast?: string;
}) {
  const e = info.who;
  const daily = e.salaryType === "variable";
  const [busy, startBusy] = useTransition();
  const [busyLabel, setBusyLabel] = useState("");
  const [paying, setPaying] = useState<PayStart | null>(null);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<"delete" | "bank" | null>(null);
  const [wrong, setWrong] = useState<CashPayment | null>(null);
  const [reason, setReason] = useState("");
  const [whole, setWhole] = useState(false);
  const [line, setLine] = useState<"all" | "advance">("all");

  const act = (label: string, action: (fd: FormData) => Promise<void>, fields: Record<string, string> | FormData) => {
    const fd = fields instanceof FormData ? fields : new FormData();
    if (!(fields instanceof FormData)) for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fd.set("return_person", e.id);
    setBusyLabel(label);
    startBusy(async () => { await action(fd); });
  };
  const goBack = useWayBack(e.id, `${HOME}${e.organization ? `?unit=${encodeURIComponent(e.organization)}` : ""}`);

  const book = advanceBook(advances, salaryMonths);
  const onAdvances = line === "advance" && book.lines.length > 0;
  const count = onAdvances ? book.lines.length : events.length;
  const show = <X,>(list: X[]) => (whole ? list : list.slice(0, FEW));
  const pick = (to: "all" | "advance") => { setLine(to); setWhole(false); };

  // The months that had anything in them, and the ones being paid now.
  const months = info.months.filter((m) => m.month === info.start || m.cash || m.waiting || m.state !== "open" || (m.mine && m.days != null));
  const rowOf = (ym: string) => salaryMonths.find((m) => m.month.slice(0, 7) === ym);

  /** Take a payment back, offered only where the database would allow it. */
  const undo = (c: CashPayment | undefined) => {
    if (!boss || !c?.entryId || (c.status !== "confirmed" && c.status !== "pending")) return null;
    const m = c.kind === "salary" ? info.months.find((x) => x.month === c.month) : null;
    if (m && !m.mine && m.state !== "open") return null;
    if (c.kind === "advance" && c.status === "confirmed" && c.amount > book.free) return null;
    return <button type="button" onClick={() => { setReason(""); setWrong(c); }}>Entered by mistake?</button>;
  };
  const byEvent = (id: string) => cash.find((c) => id === `cash-${c.id}` || (c.advanceId && id === `adv-${c.advanceId}`));
  // One handing-over can sit in two lines once a part of it became an advance.
  const together = wrong ? cash.filter((c) => c.entryId === wrong.entryId && c.status === wrong.status) : [];
  const takenBack = together.reduce((a, c) => a + c.amount, 0);

  return (
    <div>
      <SalaryStyles />
      <PersonStyles />
      <style>{`.ce-photo { width: 84px; height: 105px; border-radius: 12px; object-fit: cover; border: 1px solid var(--border); }`}</style>
      <FinanceLoadingOverlay show={busy} label={busyLabel} />

      <button type="button" className="sl-back" onClick={goBack}>← {e.organization ?? "Cash Employees"}</button>

      <header className="sp-head">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {photoUrl && <img className="ce-photo" src={photoUrl} alt="" />}
        <div className="sp-id">
          <h1>{e.name}{!e.isActive && <i className="sl-tag">Inactive</i>}</h1>
          <p>{[e.designation, e.organization, e.cashOnly ? "Paid only in cash" : "Paid by bank and in cash"].filter(Boolean).join("  ·  ")}</p>
          {e.fatherName && <p>Father / husband: <b>{e.fatherName}</b></p>}
        </div>
        <div className="sp-acts">
          {e.cashOnly && <button type="button" style={btnGhost} onClick={() => setEditing(true)}>Edit details</button>}
          <button type="button" style={btnGhost} onClick={() => setPaying({ kind: "advance" })}>Give advance</button>
          <button type="button" style={btnPrimary} onClick={() => setPaying({ kind: "salary" })}>Pay salary</button>
          {e.cashOnly && (
            <RowMenu
              name={e.name}
              items={[
                { label: e.isActive ? "Deactivate" : "Activate again", run: () => act(e.isActive ? "Deactivating…" : "Activating…", toggleCashEmployeeAction, { id: e.id, active: e.isActive ? "0" : "1" }) },
                ...(boss ? [{ label: "Pay by bank too…", run: () => setAsking("bank") }, { label: "Delete…", danger: true, run: () => setAsking("delete") }] : []),
              ]}
            />
          )}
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
              <h2>Salary, month by month</h2>
              <div className="sp-months">
                <table>
                  <thead><tr><th>Month</th><th className="r">{daily ? "Days" : "Absent"}</th><th className="r">Earned</th><th className="r">Advance cut</th>{!e.cashOnly && <th className="r">Other cuts</th>}<th className="r">In cash</th>{!e.cashOnly && <th className="r">By bank</th>}<th className="r">Left</th></tr></thead>
                  <tbody>{months.map((m) => monthRow(m))}</tbody>
                </table>
              </div>
            </section>

            <section className="sp-box">
              <h2>Details</h2>
              <dl className="sp-facts">
                {fact("Salary", `${inr(e.rate)} ${daily ? "per day" : "per month, fixed"}`, !e.rate)}
                {fact("Unit", e.organization)}
                {fact("Designation", e.designation)}
                {fact("Phone", e.phone)}
              </dl>
              {!e.cashOnly && <p className="sp-none" style={{ marginTop: 12 }}>These are changed in the Employees department.{boss && <> <Link href={`/salary/employee/${e.id}`} style={{ color: "var(--gold-dark)", fontWeight: 700 }}>Open there</Link></>}</p>}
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
              <ol className="sp-line">
                {onAdvances ? show(book.lines).map((l) => (
                  <li key={l.id} className={l.tone}>
                    <div><b className={l.gone ? "gone" : undefined}>{l.title}</b><em>{l.gone ? "" : `Balance ${inr(l.balance)}`}</em></div>
                    {l.lines.map((x) => <span key={x}>{x}</span>)}
                    <small>{[stamp(l.at), l.by].filter(Boolean).join(" · ")}{undo(l.advance && cash.find((c) => c.advanceId === l.advance!.id))}</small>
                  </li>
                )) : show(events).map((x) => (
                  <li key={x.id} className={x.tone}>
                    <b>{x.title}</b>
                    {x.lines.map((l) => <span key={l}>{l}</span>)}
                    <small>{[stamp(x.at), x.by].filter(Boolean).join(" · ")}{undo(byEvent(x.id))}</small>
                  </li>
                ))}
              </ol>
            </div>
            {count > FEW && <button type="button" className="sp-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? "Show less" : `Show all ${count}`}</button>}
          </section>
        </div>
      </div>

      {paying && <PaySheet who={e} start={paying} boss={boss} onClose={() => setPaying(null)} onPay={(fd) => { setPaying(null); act("Saving…", payEmployeeAction, fd); }} />}
      {editing && (
        <CashEmployeeSheet
          emp={e} everyone={everyone} organizations={organizations} designations={designations} onClose={() => setEditing(false)}
          onOpen={(id) => { window.location.href = `${HOME}/${id}`; }} onSave={(fd) => { setEditing(false); act("Saving…", saveCashEmployeeAction, fd); }}
        />
      )}
      {asking && <AskCash what={asking} p={e} onClose={() => setAsking(null)} onYes={() => { const what = asking; setAsking(null); act(what === "delete" ? "Deleting…" : "Saving…", what === "delete" ? deleteCashEmployeeAction : addToEmployeesAction, { id: e.id }); }} />}
      {wrong && (
        <Confirm
          title={`Cancel the payment of ${inr(takenBack)}?`} yes="Cancel this payment" no="Keep it" danger off={!reason.trim()} onClose={() => setWrong(null)}
          onYes={() => { const entry = wrong.entryId!; setWrong(null); act("Cancelling…", cancelCashPaymentAction, { entry, reason }); }}
        >
          <p>Only if it was entered by mistake. {inr(takenBack)} goes back to the Office account on the ledger{together.length > 1 ? `: ${together.map((c) => `${inr(c.amount)} ${c.kind === "salary" ? "of salary" : "of advance"}`).join(" and ")}` : ""}. It stays on this timeline as cancelled.</p>
          <div className="sl-form"><label className="wide">Reason<input autoFocus maxLength={300} value={reason} onChange={(ev) => setReason(ev.target.value)} /></label></div>
        </Confirm>
      )}
    </div>
  );

  function monthRow(m: CashMonth) {
    const st = standingOf(m);
    const cuts = m.cuts - m.other;
    const row = rowOf(m.month);
    return (
      <tr key={m.month}>
        <td><b>{monthLabel(m.month)}</b></td>
        <td className="r">{m.days ?? "–"}</td>
        <td className="r">{m.known ? fig(m.earned) : "–"}</td>
        <td className="r">{fig(m.advance)}</td>
        {!e.cashOnly && <td className="r">{!m.known || !cuts ? "–" : cuts < 0 ? `+${fig(-cuts)}` : fig(cuts)}</td>}
        <td className="r">{fig(m.cash)}{!!m.waiting && <small className="sl-wait">{fig(m.waiting)} waiting</small>}</td>
        {!e.cashOnly && <td className="r">{fig(m.bank)}</td>}
        <td className="r"><b className={st.tone || undefined}>{st.text}</b>{!!st.small && !m.waiting && !m.bank && <small>{st.small}</small>}
          {row && m.state === "open" && m.known && !m.waiting && m.left < 0 && <button type="button" className="ce-do" onClick={() => act("Saving…", cashExtraAction, { row: row.id })}>Make it an advance</button>}</td>
      </tr>
    );
  }
}
