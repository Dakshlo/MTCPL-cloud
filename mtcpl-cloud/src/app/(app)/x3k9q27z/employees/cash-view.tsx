"use client";

/**
 * The Cash Employees list: units first, then one unit with its designations
 * down the left. Made of the Employees screen's own pieces, because Daksh
 * asked for it: "keep UI of this cash module same as we have of employees."
 *
 * What differs is the right half of a row. Employees shows the bank account;
 * here it is the month's money: days, paid in cash, left to pay.
 */

import { Fragment, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FinanceLoadingOverlay } from "@/components/finance-loading-overlay";
import { unitNumber } from "@/lib/salary-units";
import { KEEP_YOUR_PLACE_CSS, useKeepYourPlace } from "@/lib/use-keep-your-place";
import { Empty, Hero, btnPrimary, groupByOrgDesig, shiftMonth } from "../../salary/salary-client";
import { inr, monthLabel, people as peopleText } from "../../salary/salary-format";
import { NO_DESIG, NO_ORG } from "../../salary/_ui/salary-ui";
import { Confirm, DaysInput, RailItem, RowMenu, SalaryStyles, keptView, leaveFor, useFreshOnReturn, useNoteView } from "../../salary/_ui/salary-parts";
import { addToEmployeesAction, cashExtraAction, deleteCashEmployeeAction, payEmployeeAction, saveCashDaysAction, saveCashEmployeeAction, toggleCashEmployeeAction } from "./actions";
import { CashEmployeeSheet } from "./cash-sheet";
import { knownOf, PaySheet, standingOf, type PayStart } from "./pay-sheet";
import { useAnswer } from "./use-answer";
import { mostDays, type CashPerson } from "./types";

const HOME = "/x3k9q27z/employees";
const unitName = (org: string) => (org === NO_ORG ? "No unit set" : org);
const jobName = (d: string) => (d === NO_DESIG ? "No designation" : d);
type Group = { key: string; title: string; list: CashPerson[]; showJob: boolean };

export function CashView({ people: given, month, payMonths, organizations, designations, boss, toast }: {
  people: CashPerson[]; month: string;
  /** The months cash can still be paid for, newest first. */
  payMonths: string[];
  organizations: string[]; designations: string[]; boss: boolean; toast?: string;
}) {
  const router = useRouter();
  const at = useSearchParams();
  const [q, setQ] = useState(() => keptView<string>("cash") ?? "");
  useNoteView("cash", q);
  const [sheet, setSheet] = useState<CashPerson | "new" | null>(null);
  const [paying, setPaying] = useState<{ p: CashPerson; start: PayStart } | null>(null);
  const [asking, setAsking] = useState<{ what: "delete" | "bank"; p: CashPerson } | null>(null);
  const { busy, act: run, refused } = useAnswer(toast);
  const [turning, startTurn] = useTransition();
  const [dayErrors, setDayErrors] = useState<Record<string, string>>({});
  useFreshOnReturn();
  // Days typed here come back with the month as it is now. The list shows
  // that, and is not read again for every man on it.
  const [newer, setNewer] = useState<Record<string, Pick<CashPerson, "now" | "advanceOpen">>>({});
  useEffect(() => setNewer({}), [given]);
  const people = useMemo(() => given.map((p) => (newer[p.id]?.now.month === p.now.month ? { ...p, ...newer[p.id] } : p)), [given, newer]);
  const { onOpen: keepPlace } = useKeepYourPlace("cash-people", "data-row");
  const onOpen = (p: CashPerson) => { keepPlace(p.id); leaveFor(p.id, p.name); };

  const units = useMemo(() => groupByOrgDesig(people, (p) => p.organization, (p) => p.designation).orgGroups, [people]);
  const unit = units.find((u) => u.org === at.get("unit")) ?? null;
  const desig = unit?.desigGroups.some(([d]) => d === at.get("desig")) ? at.get("desig") : null;

  const address = (x: { unit: string | null; desig?: string | null; month?: string }) => {
    const p = new URLSearchParams();
    const m = x.month ?? at.get("month");
    if (m) p.set("month", m);
    if (x.unit) p.set("unit", x.unit);
    if (x.desig) p.set("desig", x.desig);
    return `${HOME}${p.size ? `?${p}` : ""}`;
  };
  const go = (nextUnit: string | null, nextDesig: string | null = null) => {
    const url = address({ unit: nextUnit, desig: nextDesig });
    if (nextUnit && nextUnit === unit?.org) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
    setQ("");
  };
  const turnTo = (m: string) => { setDayErrors({}); startTurn(() => router.replace(address({ unit: at.get("unit"), desig: at.get("desig"), month: m }), { scroll: false })); };

  const act = (label: string, action: (fd: FormData) => Promise<{ toast: string }>, fields: Record<string, string> | FormData) => run(label, action, fields);

  const saveDays = async (p: CashPerson, days: number | null) => {
    let error: string | null = "No connection.";
    try {
      const r = await saveCashDaysAction(p.id, month, days);
      error = r.error;
      if (r.error === null) setNewer((m) => ({ ...m, [p.id]: { now: r.now, advanceOpen: r.advanceOpen } }));
    } catch { /* said below */ }
    setDayErrors((m) => { const n = { ...m }; if (error) n[p.id] = error; else delete n[p.id]; return n; });
  };

  const needle = q.trim().toLowerCase();
  const found = needle ? people.filter((p) => [p.name, p.fatherName, p.phone, p.designation, p.organization].some((v) => (v ?? "").toLowerCase().includes(needle))) : [];
  const payable = payMonths.includes(month);

  const table = (groups: Group[]) => (
    <div className={`sl-table ce-table${turning ? " sl-busy" : ""}`} aria-busy={turning}>
      <table>
        <thead><tr><th>Employee</th><th>Father / husband</th><th>Salary</th><th>Days</th><th>Paid in cash</th><th>Left to pay</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {groups.map((g) => (
            <Fragment key={g.key}>
              <tr className="sl-cap"><td colSpan={7}>{g.title} <span>{g.list.length}</span></td></tr>
              {g.list.map((p) => row(p, g.showJob))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );

  /** Anywhere on the row opens the person, unless something on it was pressed. */
  const openRow = (ev: React.MouseEvent, p: CashPerson) => {
    if ((ev.target as Element).closest("a, button, input") || window.getSelection()?.toString()) return;
    onOpen(p);
    router.push(`${HOME}/${p.id}`);
  };

  /** The month on the screen, unless it can no longer be paid in cash: then
   *  the box picks the month itself. */
  const paySalary = (p: CashPerson, cut = false) =>
    setPaying({ p, start: p.now.state === "open" && payable ? { kind: "salary", month, cut } : { kind: "salary" } });

  const row = (p: CashPerson, showJob: boolean) => {
    const { now: m } = p;
    const daily = p.salaryType === "variable";
    // Somebody who left, in a month they were not here.
    const gone = !p.isActive && !p.rowId && !m.cash && !m.waiting;
    const st = standingOf(m, p.rate);
    // The bank's people too, until their batch is sent for approval.
    const typing = payable && !gone && (m.mine || m.state === "open");
    return (
      <tr key={p.id} data-row={p.id} className={p.isActive ? undefined : "sl-off"} onClick={(ev) => openRow(ev, p)}>
        <td>
          <b className="sl-name"><Link className="sl-open" href={`${HOME}/${p.id}`} onClick={() => onOpen(p)}>{p.name}</Link>{!p.isActive && <i className="sl-tag">Inactive</i>}{p.cashOnly && <i className="sl-tag">Only cash</i>}</b>
          <small>{[showJob ? p.designation : null, p.phone].filter(Boolean).join(" · ") || "No phone"}</small>
        </td>
        <td className="sl-father">{p.fatherName || <span className="sl-none">Not entered</span>}</td>
        <td className="sl-pay">
          {p.rate > 0 ? <>{inr(p.rate)}<small>{daily ? "per day" : "per month"}</small></>
            : p.cashOnly ? <button type="button" className="ce-do" onClick={() => setSheet(p)}>Add salary</button>
            : <span className="sl-none">Not entered</span>}
          {p.advanceDue > (m.state === "open" ? m.advance : 0) && (typing && m.mine && m.state === "open"
            ? <button type="button" className="ce-do" onClick={() => paySalary(p, true)}>Advance {inr(p.advanceDue)}<br />Cut from pay</button>
            : <small className="sl-wait">Advance <span style={{ whiteSpace: "nowrap" }}>{inr(p.advanceDue)}</span></small>)}
        </td>
        <td>
          {gone ? <span className="sl-none">–</span> : typing ? (
            <>
              <DaysInput name={p.name} value={m.days} max={mostDays(daily, m.mine, month)} absent={false} whole={daily ? undefined : mostDays(daily, m.mine, month)} onSave={(d) => void saveDays(p, d)} onRefuse={() => {}} />
              <small>{daily ? "worked" : "present"}</small>
              {dayErrors[p.id] && <small className="sl-bad">Not saved. {dayErrors[p.id]}</small>}
            </>
          ) : m.days == null ? <span className="sl-none">–</span> : <span className="n">{m.days}<small>{daily ? "worked" : "present"}</small></span>}
        </td>
        <td className="n">{m.cash ? inr(m.cash) : <span className="sl-none">–</span>}{m.advance > 0 && <small>Advance cut {inr(m.advance)}</small>}</td>
        <td className="n">
          {gone ? <span className="sl-none">–</span> : <>
            <span className={st.tone || undefined}>{st.text}</span>{st.small && <small>{st.small}</small>}
            {p.rowId && !m.aside && m.state === "open" && m.known && p.rate > 0 && !m.waiting && m.left < 0 && <button type="button" className="ce-do" onClick={() => act("Saving…", cashExtraAction, { row: p.rowId! })}>Make it an advance</button>}
          </>}
        </td>
        <td className="sl-acts">
          <button type="button" className="ce-pay" aria-label={`Pay salary to ${p.name}`} onClick={() => paySalary(p)}>Pay</button>
          <RowMenu
            name={p.name}
            items={[
              { label: "Give advance", run: () => setPaying({ p, start: { kind: "advance" } }) },
              ...(p.cashOnly ? [
                { label: "Edit details", run: () => setSheet(p) },
                { label: p.isActive ? "Deactivate" : "Activate again", run: () => act(p.isActive ? "Deactivating…" : "Activating…", toggleCashEmployeeAction, { id: p.id, active: p.isActive ? "0" : "1" }) },
                ...(boss ? [{ label: "Pay by bank too…", run: () => setAsking({ what: "bank", p }) }, { label: "Delete…", danger: true, run: () => setAsking({ what: "delete", p }) }] : []),
              ] : []),
            ]}
          />
        </td>
      </tr>
    );
  };

  const inUnit = unit ? unit.desigGroups.flatMap(([, l]) => l).filter((p) => p.isActive) : [];

  return (
    <div>
      <SalaryStyles />
      <style>{KEEP_YOUR_PLACE_CSS}</style>
      <FinanceLoadingOverlay show={!!busy} label={busy} />
      {refused}

      {unit
        ? <button type="button" className="sl-back" onClick={() => go(null)}>← All units</button>
        : <Link className="sl-back" style={{ display: "inline-block", textDecoration: "none" }} href="/x3k9q27z">← Personal Ledger</Link>}
      <Hero
        icon="" title={unit ? unitName(unit.org) : "Cash Employees"}
        subtitle={unit
          ? [peopleText(inUnit.length), inUnit.some((p) => p.cashOnly) ? `${inUnit.filter((p) => p.cashOnly).length} paid only in cash` : ""].filter(Boolean).join("  ·  ")
          : "Everyone in Employees, and those paid only in cash. Choose a unit."}
        right={<>
          <div className="sl-month">
            <button type="button" aria-label="Previous month" onClick={() => turnTo(shiftMonth(month, -1))}>‹</button>
            <input type="month" aria-label="Month" max={payMonths[0]} value={month} onChange={(e) => e.target.value && turnTo(e.target.value)} />
            <button type="button" aria-label="Next month" disabled={month >= payMonths[0]} style={month >= payMonths[0] ? { opacity: 0.35, cursor: "default" } : undefined} onClick={() => turnTo(shiftMonth(month, 1))}>›</button>
          </div>
          <button type="button" onClick={() => setSheet("new")} style={btnPrimary}>＋ Add employee</button>
        </>}
      />

      <div className="sl-bar">
        {unit && units.length > 1 && (
          <nav className="sl-tabs" aria-label="Units">
            {units.map((x) => (
              <button key={x.org} type="button" className="sl-tab" aria-current={x.org === unit.org ? "page" : undefined} onClick={() => go(x.org)}>{unitName(x.org)} <span>{x.count}</span></button>
            ))}
          </nav>
        )}
        <div className="sl-search">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search all units: name, father, phone…" aria-label="Search all units" />
          {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search">✕</button>}
        </div>
      </div>

      {needle ? (
        found.length === 0 ? <Empty>No employee matches &ldquo;{q}&rdquo; in any unit.</Empty> : (
          <>
            <p className="sl-found">{found.length} found across all units, {monthLabel(month)}</p>
            {table(groupByOrgDesig(found, (p) => p.organization, (p) => p.designation).orgGroups.map((g) => ({ key: g.org, title: unitName(g.org), list: g.desigGroups.flatMap(([, l]) => l), showJob: true })))}
          </>
        )
      ) : unit ? (
        <div className="sl-wrap">
          <div className="sl-split">
            <nav className="sl-rail" aria-label="Designations">
              <div className="sl-rail-head">Designation</div>
              <RailItem label="All" n={unit.count} on={!desig} onClick={() => go(unit.org)} />
              {unit.desigGroups.map(([d, l]) => <RailItem key={d} label={jobName(d)} n={l.length} on={desig === d} onClick={() => go(unit.org, d)} />)}
            </nav>
            <div className="sl-main">
              {table(unit.desigGroups.filter(([d]) => !desig || d === desig).map(([d, l]) => ({ key: d, title: jobName(d), list: l, showJob: false })))}
            </div>
          </div>
        </div>
      ) : people.length === 0 ? <Empty>No employees yet. ＋ Add employee to start.</Empty> : (
        <div className="sl-list">
          {units.map((x) => (
            <button key={x.org} type="button" className="sl-row" onClick={() => go(x.org)}>
              <span className="sl-num" aria-hidden>{unitNumber(x.org) ?? unitName(x.org).charAt(0)}</span>
              <span className="sl-row-name">{unitName(x.org)}</span>
              <span className="sl-row-n">{peopleText(x.desigGroups.flatMap(([, l]) => l).filter((p) => p.isActive).length)}</span>
              <span className="sl-row-go" aria-hidden>→</span>
            </button>
          ))}
        </div>
      )}

      {paying && (
        <PaySheet
          key={paying.p.id} who={paying.p} known={knownOf(paying.p, paying.start.kind)} boss={boss} start={paying.start} onClose={() => setPaying(null)}
          onPay={(fd) => { setPaying(null); act("Saving…", payEmployeeAction, fd); }}
        />
      )}
      {sheet && (
        <CashEmployeeSheet
          emp={sheet === "new" ? null : sheet} everyone={people} organizations={organizations} designations={designations}
          startUnit={unit && unit.org !== NO_ORG ? unit.org : ""} startDesig={desig && desig !== NO_DESIG ? desig : ""}
          onClose={() => setSheet(null)} onOpen={(id) => { setSheet(null); router.push(`${HOME}/${id}`); }}
          onSave={(fd) => { setSheet(null); act("Saving…", saveCashEmployeeAction, fd); }}
        />
      )}
      {asking && <AskCash what={asking.what} p={asking.p} onClose={() => setAsking(null)} onYes={() => {
        const { what, p } = asking;
        setAsking(null);
        act(what === "delete" ? "Deleting…" : "Saving…", what === "delete" ? deleteCashEmployeeAction : addToEmployeesAction, { id: p.id });
      }} />}
    </div>
  );
}

/** Asked from the list and from the person's page. */
export function AskCash({ what, p, onYes, onClose }: { what: "delete" | "bank"; p: { name: string; fatherName: string | null; designation: string | null; organization: string | null }; onYes: () => void; onClose: () => void }) {
  const who = [p.fatherName && `Father / husband: ${p.fatherName}`, p.designation, p.organization].filter(Boolean).join(" · ");
  return what === "delete" ? (
    <Confirm title={`Delete ${p.name}?`} yes="Delete" danger onClose={onClose} onYes={onYes}>
      {who && <p>{who}</p>}
      <p>This cannot be undone. Somebody who was already paid cannot be deleted. If they have only left, use Deactivate instead.</p>
    </Confirm>
  ) : (
    <Confirm title={`Pay ${p.name} by bank too?`} yes="Add to Employees" onClose={onClose} onYes={onYes}>
      {who && <p>{who}</p>}
      <p>They will also show in the Employees department, where the office adds the bank account and pays what is left each month. This cannot be taken back.</p>
    </Confirm>
  );
}
