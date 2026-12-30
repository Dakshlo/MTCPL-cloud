"use client";

/**
 * Pay salary — one month, then one batch at a time.
 *
 * Daksh, Dec 2026: "make UI of this pay salary thing also good … make it
 * as easy as possible to use."
 *
 *   /salary/pay?month=…            → the month: its batches, and who is left
 *   /salary/pay?month=…&batch=…    → one batch: days, approval, file, paid
 *
 * What made it hard was not the look. 87 of 109 people are paid by the day,
 * and each one's days meant a dialog, a save and a page reload. Days are
 * now typed down the table like a sheet and save themselves: days WORKED
 * for daily pay, days ABSENT for a fixed salary. Somebody's advance is
 * said beside their name and cut from there; everything rarer (overtime,
 * bonus) stays behind Edit.
 *
 * A batch always says the ONE thing to do next, with its button. It goes
 * to the owner only when somebody presses "Send for approval" and has seen
 * the total (mig 259); from then on nothing in it can be changed, by
 * anybody, until the owner approves it or sends it back.
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FinanceLoadingOverlay } from "@/components/finance-loading-overlay";
import { absentCut, daysInSalaryMonth, payFigures } from "@/lib/salary-permissions";
import { compareUnits, unitNumber } from "@/lib/salary-units";
import { KEEP_YOUR_PLACE_CSS, useKeepYourPlace } from "@/lib/use-keep-your-place";
import { NO_DESIG, NO_ORG } from "./_ui/salary-ui";
import { Confirm, RailItem, Refusal, RowMenu, SalaryStyles, SendBack, Veil, Who, hold, keptView, leaveFor, useFreshOnReturn, useNoteView, useStay } from "./_ui/salary-parts";
import {
  Hero, PfExportControl, RegisterExportControl, btnGhost, btnPrimary, dayShort, daysText, groupByOrgDesig, inr, monthLabel, people, shiftMonth,
} from "./salary-client";
import { stamp } from "./salary-format";
import {
  approveSalaryBatchAction, cutAdvanceAction, dropSalaryBatchAction, groupUnbatchedIntoBatchAction, markSalaryBatchPaidAction,
  prepareSalaryBatchAction, removeSalaryPaymentAction, reopenSalaryBatchAction, saveDaysAction, sendBackSalaryBatchAction, sendSalaryBatchAction, unlockBatchHdfcAction,
  unmarkSalaryPaymentPaidAction, updateSalaryPaymentAction, upsertSalaryEmployeeAction,
} from "./actions";
import { EmployeeSheet } from "./employee-sheet";
import { missingOf, type Missing, type SalaryBatch, type SalaryEmployee, type SalaryPaymentRow } from "./salary-types";

const unitName = (org: string) => (org === NO_ORG ? "No unit set" : org);
const jobName = (d: string) => (d === NO_DESIG ? "No designation" : d);
const orgOf = (x: { organization: string | null }) => (x.organization ?? "").trim() || NO_ORG;
const jobOf = (x: { designation: string | null }) => (x.designation ?? "").trim() || NO_DESIG;
const sumOf = (rows: SalaryPaymentRow[], of: (r: SalaryPaymentRow) => number) => Math.round(rows.reduce((a, r) => a + of(r), 0) * 100) / 100;
const total = (rows: SalaryPaymentRow[]) => sumOf(rows, (r) => r.net);
/** The number in this person's box: days worked, or days absent if fixed. */
const isFixed = (r: SalaryPaymentRow) => r.salaryType === "fixed";
const boxOf = (r: SalaryPaymentRow) => (isFixed(r) ? r.absentDays : r.attendanceDays);
const amt = (n: number) => (n ? n.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "–");

/** What a person's details still lack, in words. */
function lackText(m: Missing[]): string {
  const bank = m.includes("account") ? (m.includes("ifsc") ? "bank account and IFSC" : "bank account") : m.includes("ifsc") ? "IFSC" : "";
  const all = [m.includes("salary") ? "salary" : "", bank].filter(Boolean).join(", ");
  return all && `${all.charAt(0).toUpperCase()}${all.slice(1)} missing`;
}

/** Where a batch stands, and what is stopping it. */
function standing(batch: SalaryBatch, rows: SalaryPaymentRow[], approvalOn: boolean) {
  const draft = rows.filter((r) => r.status === "draft");
  const noDays = draft.filter((r) => r.salaryType === "variable" && r.attendanceDays == null);
  // The bank refuses the whole file over one zero, so it is caught here.
  const fix = draft.filter((r) => !r.hasBank || (!noDays.includes(r) && !(r.net > 0)));
  const paid = batch.status === "paid" || draft.length === 0;
  const filed = !paid && !!batch.hdfcGeneratedAt;
  const approved = !approvalOn || !!batch.approvedAt;
  const sent = approvalOn && !!batch.sentAt;
  const next: "paid" | "pay" | "days" | "fix" | "send" | "approve" | "file" =
    paid ? "paid" : filed ? "pay" : sent ? (approved ? "file" : "approve") : noDays.length ? "days" : fix.length ? "fix" : approvalOn ? "send" : "file";
  return { draft, noDays, fix, paid, filed, sent, approved, next };
}
type Standing = ReturnType<typeof standing>;

function stateText(s: Standing, batch: SalaryBatch): { text: string; tone: string } {
  switch (s.next) {
    case "paid": return { text: `Paid${batch.paidAt ? ` on ${dayShort(batch.paidAt)}` : ""}`, tone: "sl-ok" };
    case "pay": return { text: "Bank file downloaded. Mark as paid", tone: "sl-wait" };
    case "days": return { text: `Days to enter: ${s.noDays.length}`, tone: "sl-wait" };
    case "fix": return { text: `${s.fix.length} to fix`, tone: "sl-bad" };
    case "send": return { text: "Ready. Send for approval", tone: "sl-wait" };
    case "approve": return { text: "In approval, with the owner", tone: "sl-wait" };
    default: return { text: "Approved. Download the bank file", tone: "sl-ok" };
  }
}

/* ── Days that save themselves ─────────────────────────────────────── */

type DayEntry = { id: string; days: number | null; absent: boolean };

type Live = SalaryPaymentRow & { saving?: "now" | "done" | { error: string } };

/**
 * Typed days show at once and go to the server in the background: one
 * request at a time, carrying whatever piled up during the last one, so
 * typing never waits. A failed save keeps the number and says so.
 *
 * A typed value stands in for the page's own copy only until the server's
 * copy agrees with it; after that the page's copy rules again, so an edit
 * made elsewhere is never hidden behind an old one.
 */
function useDays(monthRows: SalaryPaymentRow[], monthYm: string) {
  const router = useRouter();
  const [typed, setTyped] = useState<Map<string, { days: number | null; saving: NonNullable<Live["saving"]> }>>(new Map());
  const queue = useRef(new Map<string, DayEntry & { batchId: string }>());
  const busy = useRef(false);
  const calm = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setTyped((m) => {
      const n = new Map(m);
      for (const r of monthRows) {
        const t = n.get(r.id);
        if (t && t.saving === "done" && t.days === boxOf(r)) n.delete(r.id);
      }
      return n.size === m.size ? m : n;
    });
  }, [monthRows]);

  const pump = useCallback(async () => {
    if (busy.current || queue.current.size === 0) return;
    busy.current = true;
    const batchId = [...queue.current.values()][0].batchId;
    const sent = [...queue.current].filter(([, v]) => v.batchId === batchId);
    for (const [id] of sent) queue.current.delete(id);
    let error = "";
    try {
      const res = await saveDaysAction(batchId, sent.map(([id, v]) => ({ id, days: v.days, absent: v.absent })));
      if (!res.ok && res.locked) {
        // Sent for approval from another screen meanwhile. The typed numbers
        // go, or this screen would show days that were never sent.
        queue.current.clear();
        busy.current = false;
        setTyped(new Map());
        const p = new URLSearchParams(window.location.search);
        p.set("toast", `Not saved. ${res.error}`);
        router.replace(`/salary/pay?${p}`);
        return;
      }
      if (!res.ok) error = res.error;
    } catch {
      error = "No connection.";
    }
    setTyped((m) => {
      const n = new Map(m);
      for (const [id, v] of sent) {
        // Typed again meanwhile: that newer number is still on its way.
        if (!queue.current.has(id)) n.set(id, { days: v.days, saving: error ? { error } : "done" });
      }
      return n;
    });
    busy.current = false;
    if (queue.current.size) { void pump(); return; }
    if (calm.current) clearTimeout(calm.current);
    if (!error) calm.current = setTimeout(() => router.refresh(), 2500);
  }, [router]);

  const save = useCallback((batchId: string, items: DayEntry[]) => {
    if (calm.current) clearTimeout(calm.current);
    setTyped((m) => {
      const n = new Map(m);
      for (const it of items) n.set(it.id, { days: it.days, saving: "now" });
      return n;
    });
    for (const it of items) queue.current.set(it.id, { ...it, batchId });
    void pump();
  }, [pump]);

  /** The Edit box saves days too; its answer must not lose to an old typed one. */
  const forget = useCallback((id: string) => setTyped((m) => { if (!m.has(id)) return m; const n = new Map(m); n.delete(id); return n; }), []);

  const unsaved = [...typed.values()].filter((t) => t.saving !== "done").length;
  /** False while a typed day is not yet in the page's own copy. */
  const settled = typed.size === 0;
  useEffect(() => {
    if (!unsaved) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [unsaved]);
  useEffect(() => () => { if (calm.current) clearTimeout(calm.current); }, []);

  const rows: Live[] = useMemo(() => monthRows.map((r) => {
    const t = typed.get(r.id);
    if (!t || r.status !== "draft") return r;
    const now = isFixed(r) ? { ...r, absentDays: t.days } : { ...r, attendanceDays: t.days };
    return { ...now, ...payFigures(now, now.attendanceDays, now, monthYm), saving: t.saving };
  }), [monthRows, typed, monthYm]);

  return { rows, save, forget, unsaved, settled };
}

/* ── The page ──────────────────────────────────────────────────────── */

type Act = (label: string, action: (fd: FormData) => Promise<void>, fields: Record<string, string> | FormData) => void;

export function PayView({ employees, organizations, designations, monthYm, monthRows, batches, approvalEnabled, isBoss, toast }: {
  employees: SalaryEmployee[]; organizations: string[]; designations: string[]; monthYm: string; monthRows: SalaryPaymentRow[]; batches: SalaryBatch[];
  approvalEnabled: boolean; isBoss: boolean; toast?: string;
}) {
  const at = useSearchParams();
  const router = useRouter();
  const [turning, startTurn] = useTransition();
  const [busy, startBusy] = useTransition();
  const [busyLabel, setBusyLabel] = useState("");
  useStay(busy, toast);
  const [starting, setStarting] = useState<{ unit: string | null } | null>(null);
  const { rows, save, forget, unsaved, settled } = useDays(monthRows, monthYm);
  useFreshOnReturn();

  // A batch everybody was removed from is not worth a line.
  const live = useMemo(
    () => batches.map((b) => ({ batch: b, rows: rows.filter((r) => r.batchId === b.id) })).filter((x) => x.rows.length > 0),
    [batches, rows],
  );
  const open = live.find((x) => x.batch.id === at.get("batch")) ?? null;
  const loose = rows.filter((r) => r.batchId === null);

  const inMonth = useMemo(() => new Set(monthRows.map((r) => r.employeeId)), [monthRows]);
  const left = useMemo(() => employees.filter((e) => e.isActive && !inMonth.has(e.id)), [employees, inMonth]);
  const leftUnits = useMemo(() => groupByOrgDesig(left, (e) => e.organization, (e) => e.designation).orgGroups, [left]);

  const show = (batchId: string | null) => {
    const p = new URLSearchParams({ month: monthYm });
    if (batchId) p.set("batch", batchId);
    window.history.pushState(null, "", `/salary/pay?${p}`);
    window.scrollTo({ top: 0 });
  };
  const turnTo = (ym: string) => startTurn(() => router.push(`/salary/pay?month=${ym}`));

  const act: Act = (label, action, fields) => {
    const fd = fields instanceof FormData ? fields : new FormData();
    if (!(fields instanceof FormData)) for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fd.set("return_page", "pay");
    fd.set("return_month", monthYm);
    fd.set("return_batch", open?.batch.id ?? "");
    setBusyLabel(label);
    hold();
    startBusy(async () => { await action(fd); });
  };

  return (
    <div>
      <SalaryStyles />
      <FinanceLoadingOverlay show={busy} label={busyLabel} />
      <Refusal toast={toast} />

      {open ? (
        <BatchScreen
          key={open.batch.id}
          batch={open.batch} rows={open.rows} employees={employees} organizations={organizations} designations={designations} monthYm={monthYm} approvalOn={approvalEnabled} isBoss={isBoss}
          unsaved={unsaved} settled={settled} act={act} save={save} forget={forget} onBack={() => show(null)}
        />
      ) : (
        <>
          <Hero
            icon="" title="Pay salary" subtitle="Choose who to pay, enter the days, then send it to the owner for approval."
            right={
              <div className="sl-month">
                <button type="button" aria-label="Previous month" onClick={() => turnTo(shiftMonth(monthYm, -1))}>‹</button>
                <input type="month" aria-label="Month" value={monthYm} onChange={(e) => e.target.value && turnTo(e.target.value)} />
                <button type="button" aria-label="Next month" onClick={() => turnTo(shiftMonth(monthYm, 1))}>›</button>
              </div>
            }
          />
          <div className={`sl-wrap${turning ? " sl-busy" : ""}`} aria-busy={turning}>
            {(live.length > 0 || loose.length > 0) && (
              <>
                <h2 className="sl-h">{monthLabel(monthYm)}<small>{people(rows.length)} · {inr(total(rows))}</small></h2>
                <div className="sl-list">
                  {live.map((x) => {
                    const st = stateText(standing(x.batch, x.rows, approvalEnabled), x.batch);
                    return (
                      <button key={x.batch.id} type="button" className="sl-row" onClick={() => show(x.batch.id)}>
                        <span className="sl-row-name">{x.batch.label}</span>
                        <span className="sl-row-n">{people(x.rows.length)}</span>
                        <span className={`sl-row-state ${st.tone}`}>{st.text}</span>
                        <span className="sl-row-amt">{inr(total(x.rows))}</span>
                        <span className="sl-row-go" aria-hidden>→</span>
                      </button>
                    );
                  })}
                  {loose.length > 0 && (
                    <div className="sl-row">
                      <span className="sl-row-name">Earlier entries, not in a batch</span>
                      <span className="sl-row-n">{people(loose.length)}</span>
                      <span className="sl-row-amt">{inr(total(loose))}</span>
                      {loose.some((r) => r.status === "draft") && (
                        <button type="button" style={btnGhost} onClick={() => act("Making the batch…", groupUnbatchedIntoBatchAction, { month: monthYm })}>Make a batch</button>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {left.length > 0 ? (
              <>
                <h2 className="sl-h">
                  {rows.length ? "Not started yet" : `${monthLabel(monthYm)}: choose a unit to start`}
                  {rows.length > 0 && <small>{people(left.length)}</small>}
                </h2>
                <div className="sl-list">
                  {leftUnits.map((u) => (
                    <button key={u.org} type="button" className="sl-row" onClick={() => setStarting({ unit: u.org })}>
                      <span className="sl-num" aria-hidden>{unitNumber(u.org) ?? unitName(u.org).charAt(0)}</span>
                      <span className="sl-row-name">{unitName(u.org)}</span>
                      <span className="sl-row-n">{people(u.count)}</span>
                      <span style={{ ...btnPrimary, padding: "8px 18px" }}>Start</span>
                    </button>
                  ))}
                </div>
              </>
            ) : rows.length > 0 ? (
              <p className="sl-found" style={{ marginTop: 14 }}>Everyone is in a batch for {monthLabel(monthYm)}.</p>
            ) : (
              <p className="sl-found">No active employees yet. Add them on the Employees page first.</p>
            )}

            <div className="sl-tools">
              {left.length > 0 && <button type="button" style={btnGhost} onClick={() => setStarting({ unit: null })}>Choose people myself</button>}
              {rows.length > 0 && <PfExportControl monthYm={monthYm} rows={rows} />}
              {rows.some((r) => r.status === "paid") && <RegisterExportControl monthYm={monthYm} rows={rows} />}
            </div>
          </div>
        </>
      )}

      {starting && (
        <StartSheet
          monthYm={monthYm} left={left} started={inMonth} employees={employees} startUnit={starting.unit} onClose={() => setStarting(null)}
          onStart={(ids, label) => {
            setStarting(null);
            act("Getting the list ready…", prepareSalaryBatchAction, { month: monthYm, scope_kind: "employees", scope_values: JSON.stringify(ids), label });
          }}
        />
      )}
    </div>
  );
}

/* ── One batch ─────────────────────────────────────────────────────── */

function BatchScreen({ batch, rows, employees, organizations, designations, monthYm, approvalOn, isBoss, unsaved, settled, act, save, forget, onBack }: {
  batch: SalaryBatch; rows: Live[]; employees: SalaryEmployee[]; organizations: string[]; designations: string[]; monthYm: string; approvalOn: boolean; isBoss: boolean; unsaved: number; settled: boolean;
  act: Act; save: (batchId: string, items: DayEntry[]) => void; forget: (id: string) => void; onBack: () => void;
}) {
  const kept = keptView<{ q: string; picked: { org: string; job: string | null } | null }>(batch.id);
  const [q, setQ] = useState(kept?.q ?? "");
  const [picked, setPick] = useState(kept?.picked ?? null);
  useNoteView(batch.id, { q, picked });
  const [ask, setAsk] = useState<"send" | "approve" | "back" | "paid" | "drop" | "cancel" | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [personId, setPersonId] = useState<string | null>(null);
  const [cutId, setCutId] = useState<string | null>(null);
  // Boxes holding a number that was not accepted. A fixed salary would
  // otherwise go through whole, with the absent days still on the screen.
  const [refused, setRefused] = useState<string[]>([]);
  const refuse = (id: string, on: boolean) => setRefused((l) => (l.includes(id) === on ? l : on ? [...l, id] : l.filter((x) => x !== id)));
  const { onOpen } = useKeepYourPlace("salary-pay", "data-row");

  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e] as const)), [employees]);
  const lacking = (r: SalaryPaymentRow) => { const e = byId.get(r.employeeId); return e ? missingOf(e) : []; };
  const s = standing(batch, rows, approvalOn);
  // Sent for approval, approved, in a bank file or paid. The server refuses too.
  const locked = s.paid || s.filed || s.sent;
  // One person marked "not paid" again: say who is and who is not.
  const somePaid = !s.paid && rows.some((r) => r.status === "paid");
  const units = useMemo(() => groupByOrgDesig(rows, (r) => r.organization, (r) => r.designation).orgGroups, [rows]);
  const manyUnits = units.length > 1;
  // The last person of a designation can be moved out of it from here.
  const pick = picked && units.some((u) => u.org === picked.org && (picked.job === null || u.desigGroups.some(([j]) => j === picked.job))) ? picked : null;
  const waiting = (list: Live[]) => list.filter((r) => s.noDays.includes(r)).length;

  const needle = q.trim().toLowerCase();
  const inView = (r: Live) =>
    (needle
      ? [r.employeeName, r.fatherName, r.designation, r.organization].some((v) => (v ?? "").toLowerCase().includes(needle))
      : !pick || (orgOf(r) === pick.org && (pick.job === null || jobOf(r) === pick.job)));
  const groups = units.flatMap((u) => u.desigGroups.map(([job, list]) => ({
    key: `${u.org}|${job}`,
    title: manyUnits ? `${unitName(u.org)} · ${jobName(job)}` : jobName(job),
    list: list.filter(inView),
  }))).filter((g) => g.list.length > 0);
  const viewed = groups.flatMap((g) => g.list);
  const owing = locked ? [] : rows.filter((r) => r.status === "draft" && r.advanceOpen > 0 && !r.advance);

  // One bank account on two people is nearly always one person entered twice.
  const sharing = useMemo(() => {
    const by = new Map<string, Live[]>();
    for (const r of rows) { const ac = (r.accountNumber ?? "").trim(); if (ac) by.set(ac, [...(by.get(ac) ?? []), r]); }
    return [...by.values()].filter((l) => l.length > 1);
  }, [rows]);
  const twinOf = (r: Live) => sharing.find((l) => l.includes(r))?.filter((x) => x !== r).map((x) => x.employeeName).join(", ");

  const editing = editId ? rows.find((r) => r.id === editId) ?? null : null;
  const cutting = cutId ? rows.find((r) => r.id === cutId) ?? null : null;
  const personRow = personId ? rows.find((r) => r.id === personId) ?? null : null;
  const person = personRow ? byId.get(personRow.employeeId) ?? null : null;
  const daily = rows.filter((r) => !isFixed(r)).length;
  const steps = [
    {
      t: "Fill the days", done: s.sent || s.filed || s.paid, now: s.next === "days" || s.next === "fix" || s.next === "send",
      note: s.sent || s.filed || s.paid ? "Done" : s.noDays.length ? `${daily - s.noDays.length} of ${daily} entered` : s.fix.length ? `${s.fix.length} to fix` : "Ready to send",
    },
    ...(approvalOn ? [{ t: "Owner approval", done: s.paid || s.filed || (s.sent && s.approved), now: s.next === "approve", note: s.next === "approve" ? `Sent ${dayShort(batch.sentAt)}` : s.sent && batch.approvedAt ? `Approved ${dayShort(batch.approvedAt)}` : "" }] : []),
    { t: "Bank file", done: s.paid || s.filed, now: s.next === "file", note: batch.hdfcGeneratedAt ? `Downloaded ${dayShort(batch.hdfcGeneratedAt)}` : s.next === "file" ? "Download it" : "" },
    { t: "Paid", done: s.paid, now: s.next === "pay", note: s.paid && batch.paidAt ? `On ${dayShort(batch.paidAt)}` : s.next === "pay" ? "After the bank pays" : "" },
  ];
  const menu = [
    ...(s.filed && isBoss ? [
      { label: "Allow the bank file again", run: () => act("Allowing…", unlockBatchHdfcAction, { batch_id: batch.id }) },
      { label: "Cancel this batch…", danger: true, run: () => setAsk("cancel") },
    ] : []),
    ...(s.sent && s.approved && !s.filed && !s.paid && isBoss ? [{ label: "Send back to correct…", run: () => setAsk("back") }] : []),
    ...(!s.paid && !s.filed && !somePaid && (!s.sent || isBoss) ? [{ label: "Delete this batch…", danger: true, run: () => setAsk("drop") }] : []),
  ];

  return (
    <div>
      <style>{KEEP_YOUR_PLACE_CSS}</style>
      <button type="button" className="sl-back" onClick={onBack}>← {monthLabel(monthYm)}</button>
      <Hero
        icon="" title={batch.label}
        subtitle={`${monthLabel(monthYm)}  ·  ${people(rows.length)}  ·  ${inr(total(rows))}`}
        right={menu.length > 0 && <RowMenu name="this batch" items={menu} />}
      />

      {batch.sentBackAt && !locked && (
        <p className="sl-back-note"><b>The owner sent this back to be corrected</b>{batch.sentBackNote || "Change what is needed, then send it for approval again."}</p>
      )}

      <section className="sl-flow" aria-label="Where this batch is">
        <ol className="sl-steps">
          {steps.map((x, i) => (
            <li key={x.t} className={x.done ? "done" : x.now ? "now" : undefined} aria-current={x.now ? "step" : undefined}>
              <i aria-hidden>{x.done ? "✓" : i + 1}</i>{x.t}{x.note && <small>{x.note}</small>}
            </li>
          ))}
        </ol>
        <NextStep
          s={s} batch={batch} monthYm={monthYm} isBoss={isBoss} somePaid={somePaid} unsaved={unsaved}
          refused={rows.filter((r) => refused.includes(r.id)).map((r) => r.employeeName)}
          lacking={lacking} onPerson={setPersonId} onPay={setEditId} onAsk={setAsk}
        />
      </section>

      {owing.length > 0 && (
        <div className="sl-advs">
          {owing.length === 1 ? "Has an advance, nothing cut yet:" : `${owing.length} have an advance, nothing cut yet:`}
          {owing.slice(0, 8).map((r) => (
            <button key={r.id} type="button" className="sl-adv" onClick={() => setCutId(r.id)}>{r.employeeName} {inr(r.advanceOpen)}</button>
          ))}
          {owing.length > 8 && <span>and {owing.length - 8} more in the list</span>}
        </div>
      )}

      <div className="sl-bar">
        <div className="sl-search">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or father's name…" aria-label="Search this batch" />
          {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search">✕</button>}
        </div>
      </div>

      <div className="sl-wrap">
        <div className="sl-split">
          <nav className="sl-rail" aria-label="Designations">
            <div className="sl-rail-head">Designation</div>
            <RailItem label="All" n={rows.length} on={!pick && !needle} onClick={() => { setPick(null); setQ(""); }} />
            {units.map((u) => (
              <Fragment key={u.org}>
                {manyUnits && <RailItem label={unitName(u.org)} n={u.count} on={!needle && pick?.org === u.org && pick.job === null} onClick={() => { setPick({ org: u.org, job: null }); setQ(""); }} />}
                {u.desigGroups.map(([job, list]) => {
                  const w = waiting(list);
                  return (
                    <RailItem
                      key={job} label={manyUnits ? `– ${jobName(job)}` : jobName(job)}
                      n={w ? <span className="sl-wait">{w} left</span> : list.length}
                      on={!needle && pick?.org === u.org && pick.job === job}
                      onClick={() => { setPick({ org: u.org, job }); setQ(""); }}
                    />
                  );
                })}
              </Fragment>
            ))}
          </nav>

          <div className="sl-main">
            <div className="sl-table sl-paytable">
              <table>
                <thead>
                  <tr><th>Employee</th><th className="r">Salary</th><th style={{ textAlign: "center" }}>Days</th><th className="r">Earned</th><th className="r">PF</th><th className="r">ESI</th><th className="r">Other</th><th className="r">To pay</th><th aria-label="Actions" /></tr>
                </thead>
                <tbody>
                  {groups.length === 0 && <tr><td colSpan={9} className="sl-none">Nobody matches &ldquo;{q}&rdquo; in this batch.</td></tr>}
                  {groups.map((g) => (
                    <Fragment key={g.key}>
                      <tr className="sl-cap"><td colSpan={9}>{g.title} <span>{g.list.length}</span></td></tr>
                      {g.list.map((r) => (
                        <PayRow
                          key={r.id} r={r} locked={locked || r.status !== "draft"} twin={twinOf(r)} lack={lackText(lacking(r))} monthYm={monthYm} mark={somePaid}
                          batchId={batch.id} onOpen={() => { onOpen(r.id); leaveFor(r.employeeId, r.employeeName, settled); }} onCut={() => setCutId(r.id)}
                          onDays={(days) => save(batch.id, [{ id: r.id, days, absent: isFixed(r) }])} onRefuse={(on) => refuse(r.id, on)} onEdit={() => setEditId(r.id)} onPerson={() => setPersonId(r.id)}
                        />
                      ))}
                    </Fragment>
                  ))}
                </tbody>
                {viewed.length > 0 && (
                  <tfoot><tr>
                    <td colSpan={7}>Total for {people(viewed.length)}</td>
                    <td className="r">{amt(total(viewed))}</td><td />
                  </tr></tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      </div>

      {(ask === "send" || ask === "approve") && (
        <Snapshot
          rows={s.draft} label={batch.label} monthYm={monthYm} sending={ask === "send"}
          twins={sharing.map((l) => l.map((r) => r.employeeName).join(" and "))}
          onClose={() => setAsk(null)}
          onYes={() => {
            setAsk(null);
            if (ask === "send") act("Sending to the owner…", sendSalaryBatchAction, { batch_id: batch.id, total: String(total(s.draft)) });
            else act("Approving…", approveSalaryBatchAction, { batch_id: batch.id, sent_at: batch.sentAt ?? "" });
          }}
        />
      )}
      {ask === "back" && (
        <SendBack label={batch.label} onClose={() => setAsk(null)} onYes={(note) => { setAsk(null); act("Sending it back…", sendBackSalaryBatchAction, { batch_id: batch.id, note }); }} />
      )}
      {ask === "paid" && (
        <Confirm
          title="Mark as paid?" yes="Yes, all paid" onClose={() => setAsk(null)}
          onYes={() => { setAsk(null); act("Marking as paid…", markSalaryBatchPaidAction, { batch_id: batch.id, filed_at: batch.hdfcGeneratedAt ?? "" }); }}
        >
          <p>{people(s.draft.length)}, {inr(total(s.draft))} in all. Do this only after the money has left the bank.</p>
        </Confirm>
      )}
      {ask === "drop" && (
        <Confirm
          title={`Delete ${batch.label}?`} yes="Delete batch" danger onClose={() => setAsk(null)}
          onYes={() => { setAsk(null); act("Deleting…", dropSalaryBatchAction, { batch_id: batch.id }); }}
        >
          <p>The days and amounts entered for {people(rows.length)} in {monthLabel(monthYm)} are deleted. The employees themselves stay.</p>
        </Confirm>
      )}
      {ask === "cancel" && (
        <CancelSheet
          batch={batch} rows={rows} approvalOn={approvalOn} canDelete={!somePaid} onClose={() => setAsk(null)}
          onBack={() => { setAsk(null); act("Taking it back…", reopenSalaryBatchAction, { batch_id: batch.id, filed_at: batch.hdfcGeneratedAt ?? "" }); }}
          onDelete={() => { setAsk(null); act("Deleting…", dropSalaryBatchAction, { batch_id: batch.id, filed_at: batch.hdfcGeneratedAt ?? "" }); }}
        />
      )}
      {cutting && (
        <CutAdvance
          r={cutting} monthYm={monthYm} wait={unsaved > 0} onClose={() => setCutId(null)}
          onSave={(advance) => { setCutId(null); forget(cutting.id); act("Saving…", cutAdvanceAction, { id: cutting.id, advance }); }}
        />
      )}
      {editing && (
        <EditSheet
          r={editing} monthYm={monthYm} locked={locked || editing.status !== "draft"} isBoss={isBoss} onClose={() => setEditId(null)}
          onPerson={() => { setEditId(null); setPersonId(editing.id); }}
          onSave={(fields) => { setEditId(null); forget(editing.id); act("Saving…", updateSalaryPaymentAction, { id: editing.id, ...fields }); }}
          onRemove={() => { setEditId(null); act("Removing…", removeSalaryPaymentAction, { id: editing.id }); }}
          onUnpay={() => { setEditId(null); act("Changing…", unmarkSalaryPaymentPaidAction, { id: editing.id }); }}
        />
      )}
      {person && personRow && (
        <EmployeeSheet
          key={personRow.id} emp={person} missing={missingOf(person)} payMonth={monthLabel(monthYm)}
          organizations={organizations} designations={designations} onClose={() => setPersonId(null)}
          onSave={(fd) => { setPersonId(null); fd.set("pay_row", personRow.id); act("Saving…", upsertSalaryEmployeeAction, fd); }}
        />
      )}
    </div>
  );
}

/**
 * Owner and developer, after the bank file is out. The software cannot see
 * whether that file reached HDFC, and cancelling one that did pays everyone
 * twice, so a person has to say it did not.
 */
function CancelSheet({ batch, rows, approvalOn, canDelete, onBack, onDelete, onClose }: {
  batch: SalaryBatch; rows: SalaryPaymentRow[]; approvalOn: boolean; canDelete: boolean; onBack: () => void; onDelete: () => void; onClose: () => void;
}) {
  const [how, setHow] = useState<"back" | "delete">("back");
  const [sure, setSure] = useState(false);
  const del = how === "delete";
  return (
    <Confirm
      title={`Cancel ${batch.label}?`} no="Close" yes={del ? "Delete batch" : "Take it back"} danger={del} off={!sure}
      onYes={del ? onDelete : onBack} onClose={onClose}
    >
      <p>{people(rows.length)}, {inr(total(rows))}. Bank file downloaded on {dayShort(batch.hdfcGeneratedAt)}.</p>
      <div className="sl-either" role="radiogroup" aria-label="What to do">
        <button type="button" role="radio" aria-checked={!del} onClick={() => setHow("back")}>
          <b>Take it back to make changes</b>Days and amounts stay. {approvalOn ? "It is sent to the owner again, then a new bank file is made." : "A new bank file is made after."}
        </button>
        {canDelete && (
          <button type="button" role="radio" aria-checked={del} onClick={() => setHow("delete")}>
            <b>Delete the whole batch</b>Days and amounts of {people(rows.length)} are deleted. The employees stay.
          </button>
        )}
      </div>
      <label className="sl-sure">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
        <span><b>The old file is not uploaded in HDFC, and will not be</b>If it is already uploaded, do not cancel. Salary could be paid twice.</span>
      </label>
    </Confirm>
  );
}

/**
 * The month's figures once more, in one look, before somebody commits to
 * them: the accountant sending, or the owner approving.
 */
function Snapshot({ rows, label, monthYm, sending, twins, onYes, onClose }: {
  rows: SalaryPaymentRow[]; label: string; monthYm: string; sending: boolean; twins: string[]; onYes: () => void; onClose: () => void;
}) {
  const line = (name: string, of: (r: SalaryPaymentRow) => number, sign: "+" | "−") => {
    const v = sumOf(rows, of);
    return v ? <div><span>{name}</span><span>{sign} {inr(v)}</span></div> : null;
  };
  const fixed = rows.filter(isFixed);
  const absent = fixed.filter((r) => !!r.absentDays);
  const owing = rows.filter((r) => r.advanceOpen > 0 && !r.advance);
  const look = [
    fixed.length === 0 ? "" : absent.length === 0
      ? `No absent day is entered for ${people(fixed.length)} on a fixed salary`
      : `Absent days cut: ${absent.map((r) => `${r.employeeName} ${r.absentDays}`).slice(0, 6).join(", ")}${absent.length > 6 ? ` and ${absent.length - 6} more` : ""}`,
    owing.length ? `Has an advance, nothing cut this month: ${owing.map((r) => `${r.employeeName} ${inr(r.advanceOpen)}`).slice(0, 6).join(", ")}${owing.length > 6 ? ` and ${owing.length - 6} more` : ""}` : "",
    ...twins.map((t) => `${t} have the same bank account`),
  ].filter(Boolean);
  return (
    <Confirm title={sending ? `Send ${label} for approval?` : `Approve ${label}?`} no={sending ? "Not yet" : "Cancel"} yes={sending ? "Send for approval" : "Approve"} onYes={onYes} onClose={onClose}>
      <p className="sl-total">{inr(total(rows))}</p>
      <p>to {people(rows.length)} for {monthLabel(monthYm)}</p>
      <div className="sl-sum" style={{ marginTop: 12 }}>
        <div><span>Earned</span><span>{inr(sumOf(rows, (r) => r.gross))}</span></div>
        {line("Overtime", (r) => r.otAmount, "+")}
        {line("Bonus or extra", (r) => r.addition, "+")}
        {line("PF", (r) => r.pfAmount, "−")}
        {line("ESI", (r) => r.esiAmount, "−")}
        {line("TDS", (r) => r.tdsAmount, "−")}
        {line("Advance cut", (r) => r.advance, "−")}
        {line("Other cuts", (r) => r.otherDeduction, "−")}
        <div><span>To pay</span><span>{inr(total(rows))}</span></div>
      </div>
      {look.length > 0 && <div className="sl-look"><b>Check once</b><ul>{look.map((l) => <li key={l}>{l}</li>)}</ul></div>}
      <p style={{ margin: "14px 0 0" }}>{sending ? "After this nothing can be changed, unless the owner sends it back." : "The bank file can be downloaded after this."}</p>
    </Confirm>
  );
}

/** The one thing to do now. */
function NextStep({ s, batch, monthYm, isBoss, somePaid, unsaved, refused, lacking, onPerson, onPay, onAsk }: {
  s: Standing; batch: SalaryBatch; monthYm: string; isBoss: boolean; somePaid: boolean; unsaved: number; refused: string[];
  lacking: (r: SalaryPaymentRow) => Missing[]; onPerson: (rowId: string) => void; onPay: (rowId: string) => void;
  onAsk: (what: "send" | "approve" | "back" | "paid" | "cancel") => void;
}) {
  const plain = { ...btnGhost, background: "var(--surface)" };
  // There from the start and grey until it can be pressed: the way to the
  // owner is this button, and never the last day being typed.
  const ready = s.next === "send" && refused.length === 0 && unsaved === 0;
  const send = s.next === "days" || s.next === "fix" || s.next === "send" ? (
    <button type="button" disabled={!ready} onClick={() => onAsk("send")} style={{ ...btnPrimary, padding: "12px 22px", ...(ready ? {} : { opacity: 0.45, cursor: "not-allowed" }) }}>
      {unsaved > 0 ? "Saving days…" : "Send for approval"}
    </button>
  ) : null;

  if (s.next === "days") return (
    <div className="sl-next">
      <div><strong>Enter the days worked. {s.noDays.length} left</strong>Type the days and press Enter for the next person. It saves by itself. For a fixed salary, type only the days they were absent.</div>
      {send}
    </div>
  );
  if (s.next === "fix") return (
    <div className="sl-next">
      <div>
        <strong>{people(s.fix.length)} to fix before sending</strong>
        <ul className="sl-fix">
          {s.fix.map((r) => {
            const lack = lackText(lacking(r));
            return (
              <li key={r.id}>
                <span><b>{r.employeeName}</b>{r.fatherName && <small>{r.fatherName}</small>}</span>
                <span>{lack || (r.net < 0 ? "The cuts are more than the pay" : "Nothing to pay this month")}</span>
                <button type="button" style={{ ...plain, padding: "6px 13px" }} aria-label={`${lack ? "Add details" : "Check pay"} for ${r.employeeName}`} onClick={() => (lack ? onPerson : onPay)(r.id)}>{lack ? "Add details" : "Check pay"}</button>
              </li>
            );
          })}
        </ul>
      </div>
      {send}
    </div>
  );
  if (s.next === "send") return (
    <div className="sl-next">
      {refused.length > 0
        ? <div><strong>Correct the days of {refused.join(", ")}</strong>The number typed there is not possible in {monthLabel(monthYm)}, so it was not saved.</div>
        : <div><strong>All days are entered. Check the list, then send it</strong>{people(s.draft.length)}, {inr(total(s.draft))} to pay. You can still change anything until you send it.</div>}
      {send}
    </div>
  );
  if (s.next === "approve") return (
    <div className="sl-next held" role="status">
      <div>
        <strong>{isBoss ? "In approval, waiting for you" : "In approval, waiting for the owner"}</strong>
        {people(s.draft.length)}, {inr(total(s.draft))} to pay. Sent on {stamp(batch.sentAt)}. {isBoss ? "Nothing can be changed while it waits." : "Nothing can be changed now. If something is wrong, ask the owner to send it back."}
      </div>
      {isBoss && <span>
        <button type="button" onClick={() => onAsk("back")} style={{ ...btnGhost, padding: "11px 18px", background: "none", borderColor: "rgba(255,255,255,.6)", color: "#fff" }}>Send back</button>
        <button type="button" onClick={() => onAsk("approve")} style={{ ...btnPrimary, padding: "12px 26px", background: "#fff", color: "#3b2a10" }}>Approve</button>
      </span>}
    </div>
  );
  if (s.next === "file") return (
    <div className="sl-next">
      <div><strong>Approved. Download the bank file</strong>{people(s.draft.length)}, {inr(total(s.draft))}. It downloads once, so nobody is paid twice.</div>
      <span>
        <a href={`/api/salary/hdfc-preview-export?month=${monthYm}&batch=${batch.id}`} target="_blank" rel="noopener noreferrer" style={{ ...plain, textDecoration: "none" }}>Excel to check</a>
        <BankFile month={monthYm} batchId={batch.id} />
      </span>
    </div>
  );
  if (s.next === "pay") return (
    <div className="sl-next">
      <div><strong>{somePaid ? `${people(s.draft.length)} not paid yet` : "Upload the file in HDFC, then mark as paid"}</strong>Bank file downloaded on {dayShort(batch.hdfcGeneratedAt)}.</div>
      <span>
        {isBoss && <button type="button" onClick={() => onAsk("cancel")} style={plain}>Cancel batch</button>}
        <button type="button" onClick={() => onAsk("paid")} style={btnPrimary}>Mark as paid</button>
      </span>
    </div>
  );
  return <div className="sl-next quiet"><div><strong className="sl-ok">Paid{batch.paidAt ? ` on ${dayShort(batch.paidAt)}` : ""}</strong>Nothing more to do here.</div></div>;
}

/** Downloads in place, so the page knows the moment it happened: the server
 *  locks the batch with the same request, and a second file is refused. */
function BankFile({ month, batchId }: { month: string; batchId: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState("");
  const off = state !== "idle";

  async function download() {
    if (off) return;
    setState("busy"); setErr("");
    try {
      const res = await fetch(`/api/salary/hdfc-export?month=${month}&batch=${batchId}`, { cache: "no-store" });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        setErr(j?.error || "The file did not download. Try again.");
        setState(res.status === 409 ? "done" : "idle");
        if (res.status === 409) router.refresh();
        return;
      }
      const name = /filename="?([^"]+)"?/.exec(res.headers.get("Content-Disposition") || "")?.[1] || `salary-hdfc-${month}.001`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      setState("done");
      router.refresh();
    } catch {
      setErr("The file did not download. Check the connection and try again.");
      setState("idle");
    }
  }
  return (
    <>
      <button type="button" onClick={download} disabled={off} style={{ ...btnPrimary, opacity: off ? 0.6 : 1 }}>
        {state === "busy" ? "Downloading…" : state === "done" ? "Downloaded" : "Download bank file"}
      </button>
      {err && <span className="sl-bad" style={{ flexBasis: "100%", fontSize: 12.5 }}>{err}</span>}
    </>
  );
}

function PayRow({ r, batchId, locked, twin, lack, mark, monthYm, onDays, onRefuse, onEdit, onPerson, onCut, onOpen }: {
  r: Live; batchId: string; locked: boolean; twin?: string; lack: string; mark: boolean; monthYm: string;
  onDays: (days: number | null) => void; onRefuse: (on: boolean) => void; onEdit: () => void; onPerson: () => void; onCut: () => void; onOpen: () => void;
}) {
  const daily = !isFixed(r);
  const max = daysInSalaryMonth(monthYm);
  const other = [
    r.otAmount ? `Overtime +${amt(r.otAmount)}` : "", r.addition ? `Bonus +${amt(r.addition)}` : "",
    r.advance ? `Advance −${amt(r.advance)}` : "", r.otherDeduction ? `Cut −${amt(r.otherDeduction)}` : "", r.tdsAmount ? `TDS −${amt(r.tdsAmount)}` : "",
  ].filter(Boolean);
  const error = typeof r.saving === "object" ? r.saving.error : "";
  return (
    <tr data-row={r.id}>
      <td>
        <b className="sl-name"><Link className="sl-open" href={`/salary/employee/${r.employeeId}?month=${monthYm}&batch=${batchId}`} onClick={onOpen}>{r.employeeName}</Link></b>
        {r.fatherName && <small>{r.fatherName}</small>}
        {!locked && r.advanceOpen > 0 && (
          <button type="button" className="sl-adv" onClick={onCut}>
            {r.advance ? `Advance: cutting ${inr(r.advance)} of ${inr(r.advanceOpen)}` : `Advance ${inr(r.advanceOpen)}. Cut from pay`}
          </button>
        )}
        {lack && !locked && <small className="sl-bad">{lack}. <button type="button" className="sl-retry" onClick={onPerson}>Add</button></small>}
        {twin && <small className="sl-bad">Same bank account as {twin}. Entered twice?</small>}
      </td>
      <td className="r">{daily ? inr(r.dailySalary || r.monthlySalary) : inr(r.monthlySalary)}<small>{daily && r.dailySalary ? "per day" : "per month"}</small></td>
      <td style={{ textAlign: "center" }}>
        {!locked
          ? <DaysInput name={r.employeeName} value={boxOf(r)} max={max} absent={!daily} onSave={onDays} onRefuse={onRefuse} />
          : boxOf(r) ?? <span className="sl-none">–</span>}
        {!daily && (!locked || !!r.absentDays) && <small>{r.absentDays === 1 ? "day absent" : "days absent"}</small>}
        {r.saving === "now" && <small>Saving…</small>}
        {r.saving === "done" && <small className="sl-ok">Saved</small>}
        {error && <small className="sl-bad">{error} <button type="button" className="sl-retry" onClick={() => onDays(boxOf(r))}>Save again</button></small>}
      </td>
      <td className="r">{amt(r.gross)}{!daily && !!r.absentDays && <small className="sl-bad">−{amt(absentCut(r.monthlySalary, r.absentDays, monthYm))}</small>}</td>
      <td className="r">{amt(r.pfAmount)}</td>
      <td className="r">{amt(r.esiAmount)}</td>
      <td className="r">{other.length ? other.map((o) => <small key={o} style={{ marginTop: 0 }}>{o}</small>) : <span className="sl-none">–</span>}</td>
      <td className="r net">{amt(r.net)}{mark && <small className={r.status === "paid" ? "sl-ok" : "sl-bad"}>{r.status === "paid" ? "Paid" : "Not paid"}</small>}</td>
      <td className="sl-acts"><button type="button" onClick={onEdit} style={{ ...btnGhost, padding: "6px 10px" }}>{locked ? "View" : "Edit"}</button></td>
    </tr>
  );
}

/** Enter and the arrow keys walk the column, as in a sheet. */
function DaysInput({ name, value, max, absent, onSave, onRefuse }: { name: string; value: number | null; max: number; absent: boolean; onSave: (days: number | null) => void; onRefuse: (on: boolean) => void }) {
  const [text, setText] = useState(value == null ? "" : String(value));
  const [bad, setBad] = useState(false);
  const typing = useRef(false);
  useEffect(() => { if (!typing.current) { setText(value == null ? "" : String(value)); setBad(false); } }, [value]);
  const tell = useRef(onRefuse);
  tell.current = onRefuse;
  useEffect(() => { tell.current(bad); return () => tell.current(false); }, [bad]);

  const done = () => {
    typing.current = false;
    const t = text.trim();
    const n = t === "" ? null : Number(t);
    if (n != null && !(n >= 0 && n <= max)) { setBad(true); return; }
    setBad(false);
    if (n !== value) onSave(n);
  };
  const step = (el: HTMLInputElement, by: 1 | -1) => {
    const all = [...(el.closest("table")?.querySelectorAll<HTMLInputElement>("input.sl-days") ?? [])];
    const to = all[all.indexOf(el) + by];
    if (to) to.focus(); else el.blur();
  };
  return (
    <>
      <input
        className={`sl-days${absent ? ` off${value ? " some" : ""}` : value == null ? " need" : ""}`} inputMode="decimal" autoComplete="off" placeholder={absent ? "0" : undefined}
        aria-label={`Days ${absent ? "absent" : "worked"} for ${name}`} aria-invalid={bad}
        value={text}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => { typing.current = true; setText(e.target.value); }}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); step(e.currentTarget, 1); }
          if (e.key === "ArrowUp") { e.preventDefault(); step(e.currentTarget, -1); }
        }}
      />
      {bad && <small className="sl-bad">0 to {max} days. Not saved</small>}
    </>
  );
}

/* ── One person's advance, all or part of it ───────────────────────── */

/** "The employee has 10,000 advance and we wish to cut 5,000 this month." */
function CutAdvance({ r, monthYm, wait, onSave, onClose }: { r: SalaryPaymentRow; monthYm: string; wait: boolean; onSave: (amount: string) => void; onClose: () => void }) {
  const [text, setText] = useState(r.advance ? String(r.advance) : "");
  const cut = Number(text.replace(/,/g, "")) || 0;
  const noDays = !isFixed(r) && r.attendanceDays == null;
  const pay = r.net + r.advance;
  const half = Math.round(r.advanceOpen / 2);
  // At exactly the pay nothing is left, and the bank refuses a ₹ 0 line.
  const bad = cut < 0 ? "Type an amount." : cut > r.advanceOpen ? `Only ${inr(r.advanceOpen)} is left to cut.` : !noDays && cut > 0 && cut >= pay ? `The pay this month is ${inr(pay)}. Cut less than that, the bank does not accept a salary of ₹ 0.` : "";
  const quick = (label: string, n: number) => <button type="button" aria-pressed={text !== "" && cut === n} onClick={() => setText(String(n))}>{label}</button>;
  return (
    <Veil>
      <form className="sl-sheet" style={{ width: "min(460px, 100%)" }} role="dialog" aria-modal="true" aria-label={`Cut advance of ${r.employeeName}`} onSubmit={(e) => { e.preventDefault(); if (!bad && !wait && text.trim() !== "") onSave(String(cut)); }}>
        <Who doing={`Cut advance from ${monthLabel(monthYm)} pay`} name={r.employeeName} father={r.fatherName} facts={[`Advance to cut: ${inr(r.advanceOpen)}`]} />
        <div className="sl-sheet-body">
          <div className="sl-form">
            <label className="wide">Cut this month ₹<input className="sl-big" inputMode="decimal" autoComplete="off" autoFocus value={text} onChange={(e) => setText(e.target.value)} /></label>
          </div>
          <div className="sl-quick">
            {quick(`Whole ${inr(r.advanceOpen)}`, r.advanceOpen)}
            {r.advanceOpen > 1 && quick(`Half ${inr(half)}`, half)}
            {r.advance > 0 && quick("Nothing this month", 0)}
          </div>
          {bad && <p className="sl-bad" style={{ margin: "12px 0 0", fontSize: 13 }}>{bad}</p>}
          <div className="sl-sum">
            <div><span>Pay this month</span><span>{noDays ? "Days not entered yet" : inr(pay)}</span></div>
            <div><span>Advance cut</span><span>− {inr(cut)}</span></div>
            {!noDays && <div><span>Bank will pay</span><span>{inr(pay - cut)}</span></div>}
            <div><span>Advance left after this</span><span>{inr(Math.max(0, r.advanceOpen - cut))}</span></div>
          </div>
        </div>
        <footer>
          <span />
          <button type="button" onClick={onClose} style={btnGhost}>Cancel</button>
          <button type="submit" disabled={!!bad || wait || text.trim() === ""} style={{ ...btnPrimary, opacity: bad || wait || text.trim() === "" ? 0.5 : 1 }}>{wait ? "Saving days…" : cut ? `Cut ${inr(cut)}` : "Save"}</button>
        </footer>
      </form>
    </Veil>
  );
}

/* ── Overtime, advance and the rest, for one person ────────────────── */

function EditSheet({ r, monthYm, locked, isBoss, onClose, onPerson, onSave, onRemove, onUnpay }: {
  r: SalaryPaymentRow; monthYm: string; locked: boolean; isBoss: boolean;
  onClose: () => void; onPerson: () => void; onSave: (fields: Record<string, string>) => void; onRemove: () => void; onUnpay: () => void;
}) {
  const start = (n: number | null) => (n ? String(n) : "");
  const [f, setF] = useState({
    days: boxOf(r) == null ? "" : String(boxOf(r)),
    ot_hours: start(r.otHours),
    ot_rate: r.otHours && r.otAmount ? String(Math.round((r.otAmount / r.otHours) * 100) / 100) : "",
    advance: start(r.advance), other_deduction: start(r.otherDeduction), addition: start(r.addition),
    remarks: r.remarks ?? "", note: r.note ?? "",
  });
  const [asOpened] = useState(f);
  const [sure, setSure] = useState(false);
  const n = (v: string) => Number(v.replace(/,/g, "")) || 0;
  const daily = !isFixed(r);
  const max = daysInSalaryMonth(monthYm);
  const days = f.days.trim() === "" ? null : Number(f.days);
  const daysBad = days != null && !(days >= 0 && days <= max);
  // Overtime that was saved without hours keeps its amount until it is touched.
  const otKept = f.ot_hours === start(r.otHours) && !f.ot_rate && !r.otHours;
  const otAmount = otKept ? r.otAmount : Math.round(n(f.ot_hours) * n(f.ot_rate) * 100) / 100;
  const okDays = daysBad ? null : days;
  const x = { absentDays: daily ? null : okDays, otAmount, advance: n(f.advance), otherDeduction: n(f.other_deduction), addition: n(f.addition) };
  const fig = payFigures(r, daily ? okDays : r.attendanceDays, x, monthYm);
  const advBad = !locked && (x.advance < 0 || x.advance > r.advanceOpen);
  const absentAmt = daily ? 0 : absentCut(r.monthlySalary, okDays, monthYm);

  const field = (key: keyof typeof f, label: string, wide = false, text = false) => (
    <label className={wide ? "wide" : undefined}>
      {label}
      <input value={f[key]} disabled={locked} inputMode={text ? undefined : "decimal"} onChange={(e) => setF((p) => ({ ...p, [key]: e.target.value }))} />
    </label>
  );
  const line = (label: string, v: number, sign = "") => (v ? <div><span>{label}</span><span>{sign}{inr(v)}</span></div> : null);

  return (
    <Veil onMouseDown={onClose}>
      <form
        className="sl-sheet" style={{ width: "min(520px, 100%)" }} onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); if (!locked && !daysBad && !advBad) { const { days: d, ...rest } = f; onSave({ ...rest, [daily ? "attendance_days" : "absent_days"]: d, ot_amount: String(otAmount) }); } }}
      >
        <Who
          doing={`Pay for ${monthLabel(monthYm)}`} name={r.employeeName} father={r.fatherName}
          facts={[r.organization, r.designation, daily ? (r.dailySalary ? `${inr(r.dailySalary)} per day` : `${inr(r.monthlySalary)} per month, by days`) : `${inr(r.monthlySalary)} fixed`]}
        >
          {/* Gone once something is typed here: opening the other box would drop it. */}
          {!locked && f === asOpened && <button type="button" onClick={onPerson}>Change salary or bank details</button>}
        </Who>
        <div className="sl-sheet-body">
          <div className="sl-form">
            {field("days", daily ? "Days worked" : "Days absent (cut from the salary)", true)}
            {daysBad && <span className="sl-bad wide" style={{ fontSize: 12.5 }}>{monthLabel(monthYm)} has {max} days.</span>}
            {field("ot_hours", "Overtime hours")}
            {field("ot_rate", "Overtime ₹ per hour")}
            {(r.advanceOpen > 0 || r.advance > 0) && field("advance", locked ? "Advance cut ₹" : `Advance to cut ₹ (${inr(r.advanceOpen)} left)`, true)}
            {advBad && <span className="sl-bad wide" style={{ fontSize: 12.5 }}>Only {inr(r.advanceOpen)} of advance is left to cut.</span>}
            {field("other_deduction", "Other cut ₹")}
            {field("addition", "Bonus or extra ₹")}
            {field("remarks", "Remarks (printed on the PF register)", true, true)}
            {field("note", "Note for the office", true, true)}
          </div>
          <div className="sl-sum">
            {absentAmt > 0 && <><div><span>Salary</span><span>{inr(r.monthlySalary)}</span></div>{line(`${daysText(okDays ?? 0)} absent`, absentAmt, "− ")}</>}
            <div><span>Earned</span><span>{inr(fig.gross)}</span></div>
            {line("PF", fig.pfAmount, "− ")}{line("ESI", fig.esiAmount, "− ")}{line("TDS", fig.tdsAmount, "− ")}
            {line("Overtime", otAmount, "+ ")}{line("Bonus or extra", x.addition, "+ ")}{line("Advance", x.advance, "− ")}{line("Other cut", x.otherDeduction, "− ")}
            <div><span>To pay</span><span>{inr(fig.net)}</span></div>
          </div>
        </div>
        <footer>
          {!locked ? (
            <button type="button" onClick={() => (sure ? onRemove() : setSure(true))} style={{ ...btnGhost, color: "#b91c1c" }}>{sure ? "Yes, remove them" : "Remove from batch"}</button>
          ) : r.status === "paid" && isBoss ? (
            <button type="button" onClick={onUnpay} style={btnGhost}>Mark as not paid</button>
          ) : <span />}
          <button type="button" onClick={onClose} style={btnGhost}>{locked ? "Close" : "Cancel"}</button>
          {!locked && <button type="submit" style={btnPrimary}>Save</button>}
        </footer>
      </form>
    </Veil>
  );
}

/* ── Who to pay ────────────────────────────────────────────────────── */

/**
 * One list for every way of choosing: tick a unit, open it to untick a
 * job or a person, or search a name. There used to be three modes for it.
 */
function StartSheet({ monthYm, left, started, employees, startUnit, onClose, onStart }: {
  monthYm: string; left: SalaryEmployee[]; started: Set<string>; employees: SalaryEmployee[]; startUnit: string | null; onClose: () => void; onStart: (ids: string[], label: string) => void;
}) {
  const [on, setOn] = useState<Set<string>>(() => new Set(left.filter((e) => orgOf(e) === startUnit).map((e) => e.id)));
  const [openUnit, setOpenUnit] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const units = useMemo(() => groupByOrgDesig(left, (e) => e.organization, (e) => e.designation).orgGroups, [left]);
  const needle = q.trim().toLowerCase();
  const hits = needle ? left.filter((e) => [e.name, e.fatherName, e.designation].some((v) => (v ?? "").toLowerCase().includes(needle))) : [];

  const flip = (list: SalaryEmployee[]) => setOn((p) => {
    const n = new Set(p);
    const all = list.every((e) => n.has(e.id));
    for (const e of list) if (all) n.delete(e.id); else n.add(e.id);
    return n;
  });
  const box = (list: SalaryEmployee[]) => {
    const c = list.filter((e) => on.has(e.id)).length;
    return <input type="checkbox" checked={c === list.length} ref={(el) => { if (el) el.indeterminate = c > 0 && c < list.length; }} onChange={() => flip(list)} />;
  };
  const one = (e: SalaryEmployee, where = false) => (
    <div key={e.id} className="sl-pick one">
      <label>
        {box([e])}
        <span>{e.name}<small>{[e.fatherName, where ? e.designation : null, where ? orgOf(e) : null].filter(Boolean).join(" · ")}</small></span>
      </label>
      <em>{e.salaryType === "variable" ? `${inr(e.dailySalary ?? 0)} a day` : inr(e.monthlySalary)}</em>
    </div>
  );

  const chosen = left.filter((e) => on.has(e.id));
  const doubled = useMemo(() => {
    const by = new Map<string, string[]>();
    for (const e of left) { const ac = (e.accountNumber ?? "").trim(); if (ac && on.has(e.id)) by.set(ac, [...(by.get(ac) ?? []), e.name]); }
    return [...by.values()].filter((l) => l.length > 1);
  }, [left, on]);

  // Named after what was ticked, so the month's list reads by itself. A unit
  // is written plain only when it is the whole unit: the two men left over
  // from Unit 2 become "MTCPL UNIT-2 (2)", not a second "MTCPL UNIT-2".
  const begun = new Set(employees.filter((e) => started.has(e.id)).map(orgOf));
  const label = units
    .map((u) => ({ u, n: u.desigGroups.flatMap(([, l]) => l).filter((e) => on.has(e.id)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => compareUnits(a.u.org, b.u.org))
    .map(({ u, n }) => (n === u.count && !begun.has(u.org) ? unitName(u.org) : `${unitName(u.org)} (${n})`))
    .join(", ").slice(0, 120);

  return (
    <Veil onMouseDown={onClose}>
      <div className="sl-sheet" role="dialog" aria-label="Who to pay" onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <h2>Who are you paying for {monthLabel(monthYm)}?</h2>
          <p>People already in a batch this month are not shown.</p>
        </header>
        <div className="sl-sheet-body">
          <div className="sl-search" style={{ maxWidth: "none", marginBottom: 8 }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a name…" aria-label="Search a name" />
            {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search">✕</button>}
          </div>
          {needle ? (
            hits.length ? hits.map((e) => one(e, true)) : <p className="sl-found">Nobody left to pay matches &ldquo;{q}&rdquo;.</p>
          ) : units.map((u) => {
            const all = u.desigGroups.flatMap(([, l]) => l);
            const picked = all.filter((e) => on.has(e.id)).length;
            const isOpen = openUnit === u.org;
            return (
              <div key={u.org} className="sl-unit">
                <div className="sl-pick">
                  <label>{box(all)}<span>{unitName(u.org)}</span></label>
                  <em>{picked && picked < u.count ? `${picked} of ${u.count}` : u.count}</em>
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpenUnit(isOpen ? null : u.org)}>{isOpen ? "Hide people" : "Show people"}</button>
                </div>
                {isOpen && (
                  <div className="sl-unit-in">
                    {u.desigGroups.map(([job, list]) => (
                      <Fragment key={job}>
                        <div className="sl-pick job"><label>{box(list)}<span>{jobName(job)}</span></label><em>{list.length}</em></div>
                        {list.map((e) => one(e))}
                      </Fragment>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <footer>
          <span style={{ fontSize: 13, fontWeight: 700 }}>{people(chosen.length)} chosen</span>
          <button type="button" onClick={onClose} style={btnGhost}>Cancel</button>
          <button type="button" disabled={!chosen.length} onClick={() => onStart(chosen.map((e) => e.id), label)} style={{ ...btnPrimary, opacity: chosen.length ? 1 : 0.5 }}>Start</button>
          {doubled.map((l) => (
            <span key={l.join()} className="sl-bad" style={{ flexBasis: "100%", fontSize: 12.5 }}>{l.join(" and ")} have the same bank account. If it is one person, untick one, or they are paid twice.</span>
          ))}
        </footer>
      </div>
    </Veil>
  );
}
