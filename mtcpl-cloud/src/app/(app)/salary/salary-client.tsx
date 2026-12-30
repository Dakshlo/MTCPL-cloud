"use client";

/**
 * Employees department — client views (mig 189 + 193 + 194, Daksh Jul 2026).
 *
 * The pages, and the view each one renders:
 *   /salary                → <EmployeesView>  (master, one unit at a time — employees-view.tsx)
 *   /salary/employee/[id]  → <PersonView>     (everything about one person — person-view.tsx)
 *   /salary/pay            → <PayView>        (a month, then one batch — pay-view.tsx)
 *
 * The employee form is employee-sheet.tsx, used by the first two. Shared sub-components + helpers live here too.
 */

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { FinanceLoadingOverlay } from "@/components/finance-loading-overlay";
import { designationColor } from "@/lib/salary-designation-color";
import { compareUnits } from "@/lib/salary-units";
import { NO_DESIG, NO_ORG } from "./_ui/salary-ui";
import { dayLong, dayShort, daysText, inr, monthLabel, people } from "./salary-format";
import type { SalaryPaymentRow, PendingBatch } from "./salary-types";
import { Confirm, SalaryStyles } from "./_ui/salary-parts";
import { dropSalaryBatchAction, approveSalaryBatchAction } from "./actions";

/* ── helpers + styles ──────────────────────────────────────────────── */

export { inr, monthLabel, dayShort, dayLong, people, daysText };

export const shiftMonth = (ym: string, delta: number): string => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, (m || 1) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
export const btnPrimary: React.CSSProperties = { fontSize: 13, fontWeight: 800, padding: "10px 18px", borderRadius: 10, border: "none", color: "#fff", background: "var(--gold-dark)", cursor: "pointer", whiteSpace: "nowrap" };
export const btnGhost: React.CSSProperties = { fontSize: 12.5, fontWeight: 700, padding: "9px 14px", borderRadius: 9, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer", whiteSpace: "nowrap" };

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
