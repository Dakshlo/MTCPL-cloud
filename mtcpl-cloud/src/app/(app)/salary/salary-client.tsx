"use client";

/**
 * Employees department — client views (mig 189 + 193 + 194, Daksh Jul 2026).
 *
 * Split across THREE pages, each rendering one exported view:
 *   /salary          → <EmployeesView>   (master, one unit at a time — employees-view.tsx)
 *   /salary/pay      → <PayView>         (a month, then one batch — pay-view.tsx)
 *   /salary/records  → <RecordsView>     (Salary paid · PF · ESI, 3 sections)
 *
 * Forms post to the server actions (redirect + ?toast=); the MTCPL spinner
 * shows while in flight. Shared sub-components + helpers live here too.
 */

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useFormStatus } from "react-dom";
import { FinanceLoadingOverlay } from "@/components/finance-loading-overlay";
import { Combobox } from "@/app/(app)/invoicing/_ui/combobox";
import { PF_WAGE_CEILING } from "@/lib/salary-permissions";
import { designationColor } from "@/lib/salary-designation-color";
import { compareUnits } from "@/lib/salary-units";
import { KpiCard, KpiRow, segStyle, NO_DESIG, NO_ORG } from "./_ui/salary-ui";
import type { SalaryEmployee, SalaryPaymentRow, SalaryBatch, PaidRow, PendingBatch } from "./salary-types";
import { Confirm, SalaryStyles } from "./_ui/salary-parts";
import { upsertSalaryEmployeeAction, dropSalaryBatchAction, approveSalaryBatchAction } from "./actions";

export type { SalaryEmployee, SalaryPaymentRow, SalaryBatch, PaidRow };

/* ── helpers + styles ──────────────────────────────────────────────── */

export const inr = (n: number) => `₹ ${n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
export const monthLabel = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
};
const monthShort = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, 1)).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
};
export const shiftMonth = (ym: string, delta: number): string => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, (m || 1) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
export const dayShort = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};

const inp: React.CSSProperties = { padding: "9px 11px", fontSize: 13, border: "1px solid var(--border)", borderRadius: 9, background: "var(--bg)", color: "var(--text)", width: "100%" };
const lbl: React.CSSProperties = { fontSize: 10.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--muted)", display: "block", marginBottom: 4 };
export const btnPrimary: React.CSSProperties = { fontSize: 13, fontWeight: 800, padding: "10px 18px", borderRadius: 10, border: "none", color: "#fff", background: "var(--gold-dark)", cursor: "pointer", whiteSpace: "nowrap" };
export const btnGhost: React.CSSProperties = { fontSize: 12.5, fontWeight: 700, padding: "9px 14px", borderRadius: 9, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer", whiteSpace: "nowrap" };
export const searchInp: React.CSSProperties = { ...inp, flex: "1 1 240px", maxWidth: 380 };

function FormPending({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return <FinanceLoadingOverlay show={pending} label={label} />;
}

/** Hidden fields every form carries so the action redirects back to the SAME
 *  page + working month. */
function ReturnCtx({ monthYm, page }: { monthYm: string; page: "employees" | "pay" }) {
  const at = useSearchParams();
  return (
    <>
      {page === "employees" && (
        <>
          <input type="hidden" name="return_unit" value={at.get("unit") ?? ""} />
          <input type="hidden" name="return_desig" value={at.get("desig") ?? ""} />
        </>
      )}
      <input type="hidden" name="return_month" value={monthYm} />
      <input type="hidden" name="return_page" value={page} />
    </>
  );
}

/** Page hero — title + optional right slot, and a green toast when present. */
export function Hero({ icon, title, subtitle, right, toast }: { icon: string; title: string; subtitle: string; right?: React.ReactNode; toast?: string }) {
  const [showToast, setShowToast] = useState(true);
  // A server-action redirect keeps this component mounted — re-show for each
  // new toast so dismissing one doesn't hide all later ones.
  useEffect(() => { setShowToast(true); }, [toast]);
  return (
    <>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: "-0.02em" }}>{icon} {title}</h1>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)", maxWidth: 660 }}>{subtitle}</p>
        </div>
        {right && <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>{right}</div>}
      </div>
      {toast && showToast && (
        <div onClick={() => setShowToast(false)} style={{ marginBottom: 14, cursor: "pointer", border: "1px solid rgba(21,128,61,0.3)", background: "rgba(22,101,52,0.08)", color: "#15803d", borderRadius: 10, padding: "9px 13px", fontSize: 12.5, fontWeight: 700 }}>
          ✓ {toast} <span style={{ float: "right", opacity: 0.6 }}>✕</span>
        </div>
      )}
    </>
  );
}

/** Two-level Organization → Designation grouping. Blank org / designation sort
 *  last under NO_ORG / NO_DESIG. */
export function groupByOrgDesig<T>(items: T[], getOrg: (t: T) => string | null, getDesig: (t: T) => string | null) {
  const byOrg = new Map<string, T[]>();
  for (const it of items) { const k = (getOrg(it) ?? "").trim() || NO_ORG; const a = byOrg.get(k) ?? []; a.push(it); byOrg.set(k, a); }
  const orgGroups = [...byOrg.entries()]
    .sort((a, b) => compareUnits(a[0], b[0]))
    .map(([org, list]) => {
      const byDesig = new Map<string, T[]>();
      for (const it of list) { const k = (getDesig(it) ?? "").trim() || NO_DESIG; const a = byDesig.get(k) ?? []; a.push(it); byDesig.set(k, a); }
      const desigGroups = [...byDesig.entries()].sort((a, b) => (a[0] === NO_DESIG ? 1 : 0) - (b[0] === NO_DESIG ? 1 : 0) || a[0].localeCompare(b[0]));
      return { org, count: list.length, desigGroups };
    });
  const showOrg = orgGroups.length > 1 || (orgGroups.length === 1 && orgGroups[0].org !== NO_ORG);
  return { orgGroups, showOrg };
}

const caret = (open: boolean, color: string): React.CSSProperties => ({ fontSize: 11, transform: open ? "rotate(90deg)" : "none", transition: "transform .12s", color, display: "inline-block", width: 12 });

const bandCount: React.CSSProperties = { fontWeight: 700, color: "var(--muted)" };

type TimelineEvent = { id: string; action: string; createdAt: string; actor: string | null; added: boolean; changes: Array<{ field: string; from: string; to: string }> };

/** Owner/dev-only change history for one employee — fetched on open from
 *  /api/salary/employee-timeline. Shows added + each edit's field diffs so you
 *  can see salary rises and other changes over time. */
export function EmployeeTimelineModal({ emp, onClose }: { emp: SalaryEmployee; onClose: () => void }) {
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/salary/employee-timeline?id=${emp.id}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => { if (!alive) return; j.ok ? setEvents(j.events as TimelineEvent[]) : setErr(j.error || "Could not load the timeline."); })
      .catch(() => { if (alive) setErr("Could not load the timeline."); });
    return () => { alive = false; };
  }, [emp.id]);

  const fmt = (v: string) => { const n = Number(v.replace(/,/g, "")); return v !== "" && /^[\d.]+$/.test(v) && Number.isFinite(n) ? n.toLocaleString("en-IN") : (v || "—"); };
  const label = (ev: TimelineEvent) => ev.added ? "➕ Employee added" : ev.action === "salary_employee_activated" ? "▶ Re-activated" : ev.action === "salary_employee_deactivated" ? "⏸ Deactivated" : "✎ Edited";

  return (
    <div onMouseDown={onClose} style={{ position: "fixed", inset: 0, zIndex: 4000, background: "rgba(15,23,42,0.55)", display: "grid", placeItems: "center", padding: 16, overflowY: "auto" }}>
      <div onMouseDown={(e) => e.stopPropagation()} style={{ width: "min(560px, 100%)", background: "var(--surface, #fff)", borderRadius: 16, padding: "20px 24px", boxShadow: "0 26px 60px rgba(0,0,0,0.35)", maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ fontSize: 16, fontWeight: 900, marginBottom: 2 }}>🕑 {emp.name} — timeline</div>
        <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 16 }}>Every change to this employee, newest first. Owner / developer only.</div>
        {err ? (
          <div style={{ fontSize: 12.5, color: "#b91c1c" }}>{err}</div>
        ) : events === null ? (
          <div style={{ fontSize: 12.5, color: "var(--muted)" }}>Loading…</div>
        ) : events.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--muted)" }}>No history recorded yet — changes appear here from now on.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {events.map((ev) => (
              <div key={ev.id} style={{ borderLeft: "3px solid var(--gold-dark)", paddingLeft: 12 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, fontWeight: 800 }}>{label(ev)}</span>
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>{dayShort(ev.createdAt) || ""}{ev.actor ? ` · ${ev.actor}` : ""}</span>
                </div>
                {ev.added ? (
                  <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>Added to the employee master.</div>
                ) : ev.changes.length === 0 ? (
                  <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>Saved (no tracked field changed).</div>
                ) : (
                  <ul style={{ margin: "4px 0 0", paddingLeft: 16, fontSize: 12 }}>
                    {ev.changes.map((c, i) => (
                      <li key={i} style={{ marginBottom: 2 }}>
                        <strong>{c.field}</strong>: <span style={{ color: "#b91c1c", textDecoration: "line-through" }}>{fmt(c.from)}</span> → <span style={{ color: "#15803d", fontWeight: 700 }}>{fmt(c.to)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 18 }}>
          <button type="button" onClick={onClose} style={btnGhost}>Close</button>
        </div>
      </div>
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div style={{ border: "1px dashed var(--border)", borderRadius: 12, padding: "30px 20px", textAlign: "center", color: "var(--muted)" }}>{children}</div>;
}

/** PF-register download (xlsx) with a designation picker. */
export function PfExportControl({ monthYm, rows }: { monthYm: string; rows: SalaryPaymentRow[] }) {
  const desigs = useMemo(() => [...new Set(rows.map((r) => (r.designation ?? "").trim() || NO_DESIG))].sort((a, b) => a.localeCompare(b)), [rows]);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Set<string> | null>(null);
  const effective = sel === null ? desigs : desigs.filter((d) => sel.has(d));
  const allOn = effective.length === desigs.length;
  const noneOn = effective.length === 0;
  const disabled = rows.length === 0;
  const href = allOn ? `/api/salary/pf-export?month=${monthYm}` : `/api/salary/pf-export?month=${monthYm}&designations=${encodeURIComponent(effective.join(","))}`;
  const toggle = (d: string) => setSel((prev) => { const n = new Set(prev ?? desigs); n.has(d) ? n.delete(d) : n.add(d); return n; });
  return (
    <span style={{ position: "relative", display: "inline-block" }}>
      <button type="button" disabled={disabled} onClick={() => setOpen((o) => !o)} title="Monthly Salary & PF register (Excel)." style={btnGhost}>PF register ▾</button>
      {open && !disabled && (
        <>
          <span onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 50 }} />
          <div style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, zIndex: 51, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, boxShadow: "0 12px 34px rgba(0,0,0,0.2)", padding: 12, width: 260, maxHeight: 360, overflowY: "auto" }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--muted)", marginBottom: 8 }}>Designations to export</div>
            <label style={{ display: "flex", gap: 8, alignItems: "center", padding: "5px 0", fontWeight: 800, fontSize: 12.5, borderBottom: "1px solid var(--border)", marginBottom: 4 }}>
              <input type="checkbox" checked={allOn} ref={(el) => { if (el) el.indeterminate = !allOn && !noneOn; }} onChange={() => setSel(allOn ? new Set() : null)} /> All ({desigs.length})
            </label>
            {desigs.map((d) => {
              const dc = designationColor(d);
              return (
                <label key={d} style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 0", fontSize: 12.5 }}>
                  <input type="checkbox" checked={effective.includes(d)} onChange={() => toggle(d)} />
                  <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: dc.bg, border: `1.5px solid ${dc.fg}`, flexShrink: 0 }} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d}</span>
                </label>
              );
            })}
            <a href={href} target="_blank" rel="noopener noreferrer" onClick={() => { if (!noneOn) setOpen(false); }} style={{ ...btnPrimary, background: noneOn ? "var(--border)" : "#15803d", display: "block", textAlign: "center", marginTop: 10, textDecoration: "none", pointerEvents: noneOn ? "none" : "auto", opacity: noneOn ? 0.6 : 1 }}>⬇ Download {allOn ? "all" : effective.length}</a>
          </div>
        </>
      )}
    </span>
  );
}

/** Register of Wages (Form 11) download — of the month's PAID employees, for
 *  Everyone / chosen organizations / chosen designations. */
export function RegisterExportControl({ monthYm, rows }: { monthYm: string; rows: SalaryPaymentRow[] }) {
  const paid = useMemo(() => rows.filter((r) => r.status === "paid"), [rows]);
  const orgs = useMemo(() => [...new Set(paid.map((r) => (r.organization ?? "").trim() || NO_ORG))].sort(compareUnits), [paid]);
  const desigs = useMemo(() => [...new Set(paid.map((r) => (r.designation ?? "").trim() || NO_DESIG))].sort((a, b) => a.localeCompare(b)), [paid]);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"all" | "organization" | "designation">("all");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const disabled = paid.length === 0;
  const options = mode === "organization" ? orgs : mode === "designation" ? desigs : [];
  const chosen = [...sel];
  const canDownload = mode === "all" || chosen.length > 0;
  const href = mode === "all"
    ? `/salary/register?month=${monthYm}`
    : `/salary/register?month=${monthYm}&${mode === "organization" ? "organizations" : "designations"}=${encodeURIComponent(chosen.join(","))}`;
  const toggle = (v: string) => setSel((p) => { const n = new Set(p); n.has(v) ? n.delete(v) : n.add(v); return n; });
  const setModeReset = (k: "all" | "organization" | "designation") => { setMode(k); setSel(new Set()); };

  return (
    <span style={{ position: "relative", display: "inline-block" }}>
      <button type="button" disabled={disabled} onClick={() => setOpen((o) => !o)} title={disabled ? "Mark a batch paid first — the register is of paid wages." : "Register of Wages (Form 11) — Excel template of paid employees."} style={btnGhost}>Wage register (Form 11) ▾</button>
      {open && !disabled && (
        <>
          <span onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 50 }} />
          <div style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, zIndex: 51, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, boxShadow: "0 12px 34px rgba(0,0,0,0.2)", padding: 12, width: 280, maxHeight: 380, overflowY: "auto" }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--muted)", marginBottom: 8 }}>Register of paid wages — who?</div>
            <div style={{ display: "flex", gap: 3, padding: 3, borderRadius: 9, background: "var(--bg)", border: "1px solid var(--border)", marginBottom: 10 }}>
              {(["all", "organization", "designation"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setModeReset(k)} style={{ flex: 1, fontSize: 11.5, fontWeight: 800, padding: "6px 6px", borderRadius: 7, border: "none", cursor: "pointer", background: mode === k ? "var(--gold)" : "transparent", color: mode === k ? "#fff" : "var(--muted)", whiteSpace: "nowrap" }}>{k === "all" ? "All" : k === "organization" ? "Org" : "Desig"}</button>
              ))}
            </div>
            {mode !== "all" && (
              <div style={{ maxHeight: 200, overflowY: "auto", marginBottom: 8 }}>
                {options.map((o) => {
                  const dc = designationColor(o);
                  return (
                    <label key={o} style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 0", fontSize: 12.5 }}>
                      <input type="checkbox" checked={sel.has(o)} onChange={() => toggle(o)} />
                      <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: dc.bg, border: `1.5px solid ${dc.fg}`, flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o}</span>
                    </label>
                  );
                })}
              </div>
            )}
            <a href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => { if (!canDownload) { e.preventDefault(); return; } setOpen(false); }} aria-disabled={!canDownload}
              style={{ ...btnPrimary, background: canDownload ? "#15803d" : "var(--border)", display: "block", textAlign: "center", textDecoration: "none", pointerEvents: canDownload ? "auto" : "none", opacity: canDownload ? 1 : 0.6 }}>
              📋 Open register{mode === "all" ? " (all paid)" : chosen.length ? ` (${chosen.length})` : ""}
            </a>
            <div style={{ fontSize: 10, color: "var(--muted)", textAlign: "center", marginTop: 6 }}>Opens the register — download the Excel from there.</div>
          </div>
        </>
      )}
    </span>
  );
}

/* ═══════════════════ ✅ BATCH APPROVAL VIEW (owner) ═══════════════════ */

export function SalaryApprovalsView({ batches, toast }: { batches: PendingBatch[]; toast?: string }) {
  const [reject, setReject] = useState<PendingBatch | null>(null);
  const [busy, startBusy] = useTransition();
  const run = (action: (fd: FormData) => Promise<void>, id: string) => {
    const fd = new FormData();
    fd.set("batch_id", id); fd.set("return_page", "approvals");
    startBusy(async () => { await action(fd); });
  };
  return (
    <div>
      <SalaryStyles />
      <FinanceLoadingOverlay show={busy} label="One moment…" />
      <Hero icon="" title="Batch approval" subtitle="Open a batch to see the people in it. The bank file can be downloaded only after you approve." toast={toast} />
      {batches.length === 0 ? (
        <Empty>Nothing is waiting for your approval.</Empty>
      ) : (
        <div className="sl-list">
          {batches.map((b) => (
            <div key={b.id} className="sl-row" style={{ flexWrap: "wrap" }}>
              <span className="sl-row-name">
                {b.label}
                <small style={{ display: "block", fontSize: 12.5, fontWeight: 500, color: "var(--muted)" }}>{monthLabel(b.month)} · {b.employees} employee{b.employees === 1 ? "" : "s"} · made {dayShort(b.createdAt)}</small>
                {b.noDays > 0 && <small className="sl-wait" style={{ display: "block", fontSize: 12.5 }}>Days not entered yet for {b.noDays}, so the total will go up</small>}
              </span>
              <span className="sl-row-amt">{inr(b.net)}</span>
              <span style={{ display: "inline-flex", gap: 8, flexWrap: "wrap" }}>
                <Link href={`/salary/pay?month=${b.month}&batch=${b.id}`} style={{ ...btnGhost, textDecoration: "none" }}>Open</Link>
                <button type="button" onClick={() => setReject(b)} style={{ ...btnGhost, color: "#b91c1c" }}>Reject</button>
                <button type="button" onClick={() => run(approveSalaryBatchAction, b.id)} style={btnPrimary}>Approve</button>
              </span>
            </div>
          ))}
        </div>
      )}
      {reject && (
        <Confirm title={`Reject ${reject.label}?`} yes="Reject and delete" danger onClose={() => setReject(null)} onYes={() => { setReject(null); run(dropSalaryBatchAction, reject.id); }}>
          <p>The batch and the days entered in it are deleted. The employees themselves stay.</p>
        </Confirm>
      )}
    </div>
  );
}

/* ═══════════════════ 📊 RECORDS VIEW ═══════════════════ */

export function RecordsView({ employees, paidRows, toast }: { employees: SalaryEmployee[]; paidRows: PaidRow[]; toast?: string }) {
  const [section, setSection] = useState<"paid" | "pf" | "esi">("paid");
  return (
    <div>
      <Hero icon="" title="Records" subtitle="Everything from paid months — salary paid, PF deducted and ESI deducted." toast={toast} />
      <div style={{ display: "inline-flex", gap: 2, padding: 3, borderRadius: 9, background: "var(--bg)", border: "1px solid var(--border)", marginBottom: 18, flexWrap: "wrap" }}>
        <button type="button" onClick={() => setSection("paid")} style={segStyle(section === "paid")}>📊 Salary paid</button>
        <button type="button" onClick={() => setSection("pf")} style={segStyle(section === "pf")}>🏛 PF record</button>
        <button type="button" onClick={() => setSection("esi")} style={segStyle(section === "esi")}>🏥 ESI record</button>
      </div>
      <RecordSection kind={section} employees={employees} paidRows={paidRows} />
    </div>
  );
}

/** Grouped (org → designation), collapsible, searchable per-employee record —
 *  one component for Salary-paid / PF / ESI. */
function RecordSection({ kind, employees, paidRows }: { kind: "paid" | "pf" | "esi"; employees: SalaryEmployee[]; paidRows: PaidRow[] }) {
  const [openEmp, setOpenEmp] = useState<string | null>(null);
  const [q, setQ] = useState("");
  // Both levels default OPEN, same as the Employees master — see the
  // note there. Search force-opens both so the matched employee shows.
  const [orgCollapsed, setOrgCollapsed] = useState<Set<string>>(new Set());
  const [desigCollapsed, setDesigCollapsed] = useState<Set<string>>(new Set());
  const toggleOrg = (k: string) => setOrgCollapsed((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const toggleDesig = (k: string) => setDesigCollapsed((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const amountOf = (r: PaidRow) => (kind === "paid" ? r.net : kind === "pf" ? r.pfAmount : r.esiAmount);
  const enabledOf = (e: SalaryEmployee) => (kind === "paid" ? true : kind === "pf" ? e.pfEnabled : e.esiEnabled);
  const NAME = kind === "paid" ? "Salary" : kind === "pf" ? "PF" : "ESI";
  const numOf = (e: SalaryEmployee) => (kind === "pf" ? e.uan : kind === "esi" ? e.esiNumber : null);
  const numLabel = kind === "pf" ? "UAN" : "ESI no.";

  const rows = useMemo(() => paidRows.filter((r) => (kind === "paid" ? r.net !== 0 : amountOf(r) > 0)), [paidRows, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const byEmp = useMemo(() => {
    const m = new Map<string, PaidRow[]>();
    for (const r of rows) { const a = m.get(r.employeeId) ?? []; a.push(r); m.set(r.employeeId, a); }
    return m;
  }, [rows]);
  const withIt = employees.filter((e) => (kind === "paid" ? byEmp.has(e.id) : enabledOf(e) || byEmp.has(e.id)));
  const grand = rows.reduce((a, r) => a + amountOf(r), 0);

  // Month-wise summary (Salary paid) — quick totals across the top.
  const monthTotals = useMemo(() => {
    if (kind !== "paid") return [];
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.month, (m.get(r.month) ?? 0) + r.net);
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [rows, kind]);

  const needle = q.trim().toLowerCase();
  const filtered = needle ? withIt.filter((e) => [e.name, e.designation, e.organization, numOf(e), e.accountNumber].some((v) => (v ?? "").toLowerCase().includes(needle))) : withIt;
  const { orgGroups, showOrg } = groupByOrgDesig(filtered, (e) => e.organization, (e) => e.designation);
  const searching = needle.length > 0;
  const orgOpen = (k: string) => searching || !orgCollapsed.has(k);
  const desigOpen = (k: string) => searching || !desigCollapsed.has(k);

  const groupTotal = (emps: SalaryEmployee[]) => emps.reduce((a, e) => a + (byEmp.get(e.id) ?? []).reduce((s, r) => s + amountOf(r), 0), 0);

  const card = (e: SalaryEmployee) => {
    const empRows = (byEmp.get(e.id) ?? []).slice().sort((a, b) => b.month.localeCompare(a.month));
    const total = empRows.reduce((a, r) => a + amountOf(r), 0);
    const isCardOpen = openEmp === e.id;
    return (
      // No coloured left rule and no designation chip. Every card in a
      // group carried the same hue and repeated the heading three
      // lines above it — a stripe and a tag that said what the caption
      // had already said.
      <div key={e.id} style={{ border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden", background: "var(--surface)", boxShadow: "var(--shadow)" }}>
        <button type="button" onClick={() => setOpenEmp(isCardOpen ? null : e.id)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "12px 14px", background: "var(--bg)", border: "none", cursor: "pointer", textAlign: "left", color: "var(--text)" }}>
          <span style={caret(isCardOpen, "var(--muted)")}>▶</span>
          <span style={{ fontSize: 14, fontWeight: 800 }}>{e.name}</span>
          {numOf(e) && <span style={{ fontSize: 11, fontFamily: "ui-monospace, monospace", color: "var(--muted)" }}>{numLabel} {numOf(e)}</span>}
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)" }}>{empRows.length} month{empRows.length !== 1 ? "s" : ""}</span>
          <span style={{ marginLeft: "auto", fontSize: 14, fontWeight: 800, fontFamily: "ui-monospace, monospace", color: "#15803d" }}>{inr(total)}</span>
        </button>
        {isCardOpen && (
          <div style={{ padding: "8px 14px 14px", overflowX: "auto" }}>
            {empRows.length === 0 ? (
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Nothing yet — appears once a month with {NAME} is marked paid.</div>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 340 }}>
                <thead><tr>
                  {["Month", "Paid on", NAME].map((h, i) => (
                    <th key={h} style={{ textAlign: i === 2 ? "right" : "left", padding: "6px 9px", fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--muted)", borderBottom: "2px solid var(--border)", whiteSpace: "nowrap" }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {empRows.map((r) => (
                    <tr key={r.month}>
                      <td style={{ padding: "7px 9px", fontSize: 12.5, fontWeight: 700, borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" }}>{monthLabel(r.month)}</td>
                      <td style={{ padding: "7px 9px", fontSize: 12, color: "var(--muted)", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" }}>{dayShort(r.paidAt) || "—"}</td>
                      <td style={{ padding: "7px 9px", fontSize: 13, fontWeight: 800, fontFamily: "ui-monospace, monospace", textAlign: "right", borderBottom: "1px solid var(--border)" }}>{inr(amountOf(r))}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={2} style={{ padding: "7px 9px", fontSize: 11.5, fontWeight: 900, borderTop: "2px solid var(--border)" }}>Total · {empRows.length} month{empRows.length === 1 ? "" : "s"}</td>
                    <td style={{ padding: "7px 9px", fontSize: 13.5, fontWeight: 900, fontFamily: "ui-monospace, monospace", textAlign: "right", borderTop: "2px solid var(--border)", color: "#15803d" }}>{inr(total)}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <KpiRow>
        <KpiCard label={`${NAME} till date`} value={inr(grand)} sub={`${withIt.length} employee${withIt.length === 1 ? "" : "s"}`} tone="success" icon={kind === "paid" ? "💸" : kind === "pf" ? "🏛" : "🏥"} />
        <KpiCard label="Months on record" value={String(new Set(rows.map((r) => r.month)).size)} tone="neutral" icon="📅" />
      </KpiRow>

      {kind === "paid" && monthTotals.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
          {monthTotals.map(([m, t]) => (
            <span key={m} style={{ fontSize: 12, fontWeight: 700, padding: "6px 11px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--bg)" }}>
              <span style={{ color: "var(--muted)" }}>{monthShort(m)}</span> · <span style={{ fontFamily: "ui-monospace, monospace", fontWeight: 800 }}>{inr(t)}</span>
            </span>
          ))}
        </div>
      )}

      {withIt.length > 0 && (
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search name, designation, site${kind !== "paid" ? `, ${numLabel}` : ""}…`} style={searchInp} />
          {q && <span style={{ fontSize: 12, color: "var(--muted)" }}>{filtered.length} of {withIt.length}</span>}
        </div>
      )}

      {withIt.length === 0 ? (
        <Empty>No {NAME} on record yet — it builds itself once a batch is marked paid.</Empty>
      ) : filtered.length === 0 ? (
        <Empty>No employee matches &ldquo;{q}&rdquo;.</Empty>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {orgGroups.map((og) => {
            const oKey = `o:${og.org}`;
            const oOpen = orgOpen(oKey);
            return (
              <div key={og.org} style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                {showOrg && (
                  <button type="button" onClick={() => toggleOrg(oKey)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 12px", borderRadius: 10, background: "var(--bg)", color: "var(--text)", border: "1px solid var(--border)", borderLeft: "3px solid var(--gold-dark)", fontSize: 12, fontWeight: 900, letterSpacing: "0.04em", cursor: "pointer", textAlign: "left" }}>
                    <span style={caret(oOpen, "var(--gold-dark)")}>▶</span> {og.org} <span style={bandCount}>· {og.count}</span>
                    <span style={{ marginLeft: "auto", fontFamily: "ui-monospace, monospace" }}>{inr(groupTotal(og.desigGroups.flatMap(([, e]) => e)))}</span>
                  </button>
                )}
                {oOpen && og.desigGroups.map(([desig, emps]) => {
                  const dKey = `${oKey}|d:${desig}`;
                  const dOpen = desigOpen(dKey);
                  return (
                    <div key={desig} style={{ display: "flex", flexDirection: "column", gap: 8, paddingLeft: showOrg ? 12 : 0 }}>
                      <button type="button" onClick={() => toggleDesig(dKey)} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--muted)", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
                        <span style={caret(dOpen, "currentColor")}>▶</span> {desig} <span style={{ opacity: 0.8 }}>· {emps.length}</span>
                        <span style={{ marginLeft: "auto", fontFamily: "ui-monospace, monospace", color: "var(--muted)" }}>{inr(groupTotal(emps))}</span>
                      </button>
                      {dOpen && emps.map(card)}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ═══════════════════ MODALS ═══════════════════ */

function FormSection({ title, tone, children }: { title: string; tone?: string; children: React.ReactNode }) {
  return (
    <div style={{ border: `1px solid ${tone ?? "var(--border)"}`, borderRadius: 12, padding: "14px 16px", background: "var(--surface)" }}>
      <div style={{ fontSize: 11.5, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--gold-dark)", marginBottom: 10 }}>{title}</div>
      {children}
    </div>
  );
}

/** Big, prominent on/off switch — for the three toggles (fixed, PF, ESI). */
function BigToggle({ on, onChange, onLabel, offLabel, accent }: { on: boolean; onChange: (v: boolean) => void; onLabel: string; offLabel: string; accent: string }) {
  return (
    <button type="button" onClick={() => onChange(!on)} style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "11px 14px", borderRadius: 10, cursor: "pointer", border: `2px solid ${on ? accent : "var(--border)"}`, background: on ? `${accent}14` : "var(--bg)", color: "var(--text)", textAlign: "left" }}>
      <span aria-hidden style={{ position: "relative", width: 40, height: 22, borderRadius: 999, background: on ? accent : "var(--border)", flexShrink: 0, transition: "background .15s" }}>
        <span style={{ position: "absolute", top: 2, left: on ? 20 : 2, width: 18, height: 18, borderRadius: "50%", background: "#fff", transition: "left .15s", boxShadow: "0 1px 3px rgba(0,0,0,0.4)" }} />
      </span>
      <span style={{ fontSize: 13.5, fontWeight: 800, color: on ? accent : "var(--muted)" }}>{on ? onLabel : offLabel}</span>
    </button>
  );
}

export function EmployeeModal({ emp, startUnit = "", startDesig = "", organizations, designations, onClose }: {
  emp: SalaryEmployee | null;
  /** A new employee starts in the unit and job being looked at. */
  startUnit?: string; startDesig?: string;
  organizations: string[]; designations: string[]; onClose: () => void;
}) {
  const [pfOn, setPfOn] = useState(emp ? emp.pfEnabled : true);
  const [esiOn, setEsiOn] = useState(emp ? emp.esiEnabled : false);
  const [tdsOn, setTdsOn] = useState(emp ? emp.tdsEnabled : false);
  const [organization, setOrganization] = useState(emp ? emp.organization ?? "" : startUnit);
  const [designation, setDesignation] = useState(emp ? emp.designation ?? "" : startDesig);
  // Salary type is NOT pre-selected for a new employee — the salary field stays
  // disabled until Fixed or By-attendance is chosen (Daksh).
  const [salaryType, setSalaryType] = useState<"fixed" | "variable" | null>(emp?.salaryType ?? null);
  const initialAmount = emp ? String((emp.salaryType === "variable" ? emp.dailySalary : emp.monthlySalary) ?? "") : "";
  const [salaryAmount, setSalaryAmount] = useState(initialAmount);
  const chooseType = (t: "fixed" | "variable") => {
    setSalaryType(t);
    // Restore the stored figure if switching back to the employee's own type,
    // else clear (a monthly figure isn't a daily rate and vice-versa).
    setSalaryAmount(emp && emp.salaryType === t ? String((t === "variable" ? emp.dailySalary : emp.monthlySalary) ?? "") : "");
  };
  const canSave = !!salaryType && salaryAmount.trim() !== "";
  const green = "#15803d", gold = "var(--gold-dark)";

  return (
    <div onMouseDown={onClose} style={{ position: "fixed", inset: 0, zIndex: 4000, background: "rgba(15,23,42,0.55)", display: "grid", placeItems: "center", padding: 16, overflowY: "auto" }}>
      <div onMouseDown={(e) => e.stopPropagation()} style={{ width: "min(940px, 100%)", background: "var(--bg, #fff)", borderRadius: 16, padding: "22px 26px", boxShadow: "0 26px 60px rgba(0,0,0,0.35)", maxHeight: "94vh", overflowY: "auto" }}>
        <div style={{ fontSize: 19, fontWeight: 900, marginBottom: 4 }}>{emp ? `✎ ${emp.name}` : "＋ Add employee"}</div>
        <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 16 }}>Fill what you have — a bank account + IFSC is needed before the HDFC sheet can include them.</div>
        <form action={upsertSalaryEmployeeAction} autoComplete="off" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {emp && <input type="hidden" name="id" value={emp.id} />}
          <ReturnCtx monthYm="" page="employees" />
          <FormPending label={emp ? "Saving employee…" : "Adding employee…"} />
          {/* The PF/ESI/TDS switches are buttons — carry their state to the server. */}
          <input type="hidden" name="pf_enabled" value={pfOn ? "1" : "0"} />
          <input type="hidden" name="esi_enabled" value={esiOn ? "1" : "0"} />
          <input type="hidden" name="tds_enabled" value={tdsOn ? "1" : "0"} />

          <FormSection title="🪪 Basic details">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
              <label><span style={lbl}>Name *</span><input name="name" required defaultValue={emp?.name ?? ""} style={inp} /></label>
              <label><span style={lbl}>Father / husband name</span><input name="father_name" defaultValue={emp?.fatherName ?? ""} style={inp} /></label>
              <label><span style={lbl}>Phone</span><input name="phone" defaultValue={emp?.phone ?? ""} style={inp} /></label>
              <label><span style={lbl}>Organization / site</span><Combobox value={organization} onChange={setOrganization} options={organizations} name="organization" placeholder="e.g. Main Office…" inputStyle={inp} /></label>
              <label><span style={lbl}>Designation</span><Combobox value={designation} onChange={setDesignation} options={designations} name="designation" placeholder="Pick or type…" inputStyle={inp} /></label>
              <label><span style={lbl}>Aadhaar no.</span><input name="aadhaar" inputMode="numeric" maxLength={12} defaultValue={emp?.aadhaar ?? ""} placeholder="12 digits" style={{ ...inp, fontFamily: "ui-monospace, monospace" }} /></label>
              <label><span style={lbl}>Joined on</span><input type="date" name="joined_on" defaultValue={emp?.joinedOn ?? ""} style={inp} /></label>
            </div>
          </FormSection>

          <FormSection title="💰 Salary" tone={salaryType ? undefined : "rgba(180,83,9,0.5)"}>
            <input type="hidden" name="salary_type" value={salaryType ?? "fixed"} />
            <div style={{ marginBottom: 10 }}>
              <span style={lbl}>How is this employee paid? *</span>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <button type="button" onClick={() => chooseType("fixed")} style={{ padding: "12px", borderRadius: 10, cursor: "pointer", textAlign: "left", border: `2px solid ${salaryType === "fixed" ? gold : "var(--border)"}`, background: salaryType === "fixed" ? "rgba(201,161,74,0.12)" : "var(--bg)", color: "var(--text)" }}>
                  <div style={{ fontSize: 13.5, fontWeight: 900, color: salaryType === "fixed" ? gold : "var(--text)" }}>{salaryType === "fixed" ? "● " : "○ "}Fixed salary</div>
                  <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 2 }}>Full monthly amount, whatever the attendance</div>
                </button>
                <button type="button" onClick={() => chooseType("variable")} style={{ padding: "12px", borderRadius: 10, cursor: "pointer", textAlign: "left", border: `2px solid ${salaryType === "variable" ? "#b45309" : "var(--border)"}`, background: salaryType === "variable" ? "rgba(217,119,6,0.1)" : "var(--bg)", color: "var(--text)" }}>
                  <div style={{ fontSize: 13.5, fontWeight: 900, color: salaryType === "variable" ? "#b45309" : "var(--text)" }}>{salaryType === "variable" ? "● " : "○ "}⏱ By attendance</div>
                  <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 2 }}>Daily rate × days present</div>
                </button>
              </div>
            </div>
            <label>
              <span style={lbl}>{salaryType === "variable" ? "Daily salary (₹) *" : salaryType === "fixed" ? "Monthly salary (₹) *" : "Salary — choose a type above first"}</span>
              <input
                name={salaryType === "variable" ? "daily_salary" : "monthly_salary"}
                inputMode="decimal"
                value={salaryAmount}
                onChange={(e) => setSalaryAmount(e.target.value)}
                disabled={!salaryType}
                placeholder={salaryType ? (salaryType === "variable" ? "e.g. 600 per day" : "e.g. 20000 per month") : "Pick Fixed or By attendance ↑"}
                style={{ ...inp, background: salaryType ? "var(--bg)" : "var(--surface)", opacity: salaryType ? 1 : 0.6, cursor: salaryType ? "text" : "not-allowed" }}
              />
            </label>
            <label style={{ display: "block", marginTop: 12 }}>
              <span style={lbl}>Min. rate of wages (₹ / month)</span>
              <input name="min_wage_rate" inputMode="decimal" defaultValue={emp?.minWageRate != null ? String(emp.minWageRate) : ""} placeholder="statutory minimum — for the register" style={inp} />
              <span style={{ fontSize: 10.5, color: "var(--muted)" }}>Reference only — prints in the register&apos;s &ldquo;Min. Rate of Wages (A)&rdquo; column. Does not change pay.</span>
            </label>
          </FormSection>

          <FormSection title="🏦 Bank — for the HDFC sheet">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
              <label><span style={lbl}>Bank name</span><input name="bank_name" defaultValue={emp?.bankName ?? ""} style={inp} /></label>
              <label><span style={lbl}>Account number</span><input name="account_number" defaultValue={emp?.accountNumber ?? ""} style={{ ...inp, fontFamily: "ui-monospace, monospace" }} /></label>
              <label><span style={lbl}>IFSC</span><input name="ifsc" defaultValue={emp?.ifsc ?? ""} style={{ ...inp, textTransform: "uppercase", fontFamily: "ui-monospace, monospace" }} /></label>
              <label style={{ gridColumn: "1 / -1" }}>
                <span style={lbl}>Beneficiary name (bank sheet)</span>
                <input name="beneficiary_name" defaultValue={emp?.beneficiaryName ?? ""} placeholder="Auto from name if left blank" style={{ ...inp, textTransform: "uppercase" }} />
                <span style={{ fontSize: 10.5, color: "var(--muted)" }}>Max 20 chars, A–Z 0–9 space period — must match the bank&apos;s beneficiary registration.</span>
              </label>
            </div>
          </FormSection>

          <FormSection title="🏛 PF · 🏥 ESI · 🧾 TDS">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 14 }}>
              <div>
                <BigToggle on={pfOn} onChange={setPfOn} onLabel="PF applicable ✓" offLabel="PF not applicable" accent={green} />
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10, opacity: pfOn ? 1 : 0.5 }}>
                  <label><span style={lbl}>UAN / PF number</span><input name="uan" defaultValue={emp?.uan ?? ""} disabled={!pfOn} style={{ ...inp, fontFamily: "ui-monospace, monospace" }} /></label>
                  <label><span style={lbl}>PF %</span><input name="pf_percent" inputMode="decimal" defaultValue={String(emp?.pfPercent ?? 12)} disabled={!pfOn} style={inp} /></label>
                </div>
                <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 5 }}>PF = pf% of min(earned, {inr(PF_WAGE_CEILING)}).</div>
              </div>
              <div>
                <BigToggle on={esiOn} onChange={setEsiOn} onLabel="ESI applicable ✓" offLabel="ESI not applicable" accent="#7c3aed" />
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10, opacity: esiOn ? 1 : 0.5 }}>
                  <label><span style={lbl}>ESI number</span><input name="esi_number" defaultValue={emp?.esiNumber ?? ""} disabled={!esiOn} style={{ ...inp, fontFamily: "ui-monospace, monospace" }} /></label>
                  <label><span style={lbl}>ESI %</span><input name="esi_percent" inputMode="decimal" defaultValue={String(emp?.esiPercent ?? 0.75)} disabled={!esiOn} style={inp} /></label>
                </div>
                <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 5 }}>ESI = esi% of earned salary (default 0.75%).</div>
              </div>
              <div>
                <BigToggle on={tdsOn} onChange={setTdsOn} onLabel="TDS applicable ✓" offLabel="TDS not applicable" accent="#0891b2" />
                <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 10, marginTop: 10, opacity: tdsOn ? 1 : 0.5 }}>
                  <label><span style={lbl}>TDS %</span><input name="tds_percent" inputMode="decimal" defaultValue={String(emp?.tdsPercent ?? 10)} disabled={!tdsOn} style={inp} /></label>
                </div>
                <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 5 }}>TDS = tds% of earned salary (default OFF).</div>
              </div>
            </div>
          </FormSection>

          <label style={{ display: "block" }}><span style={lbl}>Notes</span><input name="notes" defaultValue={emp?.notes ?? ""} style={inp} /></label>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, alignItems: "center" }}>
            {!canSave && <span style={{ fontSize: 11.5, color: "#b45309", fontWeight: 700, marginRight: "auto" }}>Choose Fixed / By-attendance and enter the salary to save.</span>}
            <button type="button" onClick={onClose} style={btnGhost}>Cancel</button>
            <button type="submit" disabled={!canSave} style={{ ...btnPrimary, opacity: canSave ? 1 : 0.5, cursor: canSave ? "pointer" : "not-allowed" }}>{emp ? "✓ Save employee" : "＋ Add employee"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
