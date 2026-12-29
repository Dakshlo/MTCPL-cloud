"use client";

/**
 * Employees — the master list, one unit at a time.
 *
 * Daksh, Dec 2026: "it's confusing, all unit employees on one screen.
 * First we will show units, then click on one unit and it will show only
 * that unit's employees … on the left side show designation wise."
 *
 *   /salary                       → the units, as cards
 *   /salary?unit=…                → that unit: jobs down the left, people right
 *   /salary?unit=…&desig=…        → one job in that unit
 *
 * Unit and job live in the ADDRESS, not in state. The browser's Back
 * button then walks out the way you walked in, and a save — which
 * redirects through the server — comes back to the same unit and job
 * (ReturnCtx carries both).
 *
 * Search always looks across every unit. Somebody searching a name does
 * not necessarily know which unit the man is in, and "no match" when he
 * is one unit over would be a lie.
 */

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { FinanceLoadingOverlay } from "@/components/finance-loading-overlay";
import { unitNumber } from "@/lib/salary-units";
import { NO_DESIG, NO_ORG } from "./_ui/salary-ui";
import {
  Empty, EmployeeModal, EmployeeTimelineModal, Hero, btnGhost, btnPrimary, groupByOrgDesig, inr,
} from "./salary-client";
import { SalaryImportButton } from "./salary-import";
import { deleteSalaryEmployeeAction, toggleSalaryEmployeeAction } from "./actions";
import type { SalaryEmployee } from "./salary-types";

type Unit = ReturnType<typeof groupByOrgDesig<SalaryEmployee>>["orgGroups"][number];

const people = (n: number) => `${n} employee${n === 1 ? "" : "s"}`;
const unitName = (org: string) => (org === NO_ORG ? "No unit set" : org);
const jobName = (d: string) => (d === NO_DESIG ? "No designation" : d);

/** The figures shown for a unit, and for everybody. Active people only —
 *  they are who gets paid. */
function figures(list: SalaryEmployee[]) {
  const on = list.filter((e) => e.isActive);
  return {
    active: on.length,
    inactive: list.length - on.length,
    fixed: on.reduce((a, e) => a + (e.salaryType === "fixed" ? e.monthlySalary : 0), 0),
    daily: on.filter((e) => e.salaryType === "variable").length,
    pf: on.filter((e) => e.pfEnabled).length,
    esi: on.filter((e) => e.esiEnabled).length,
    noBank: on.filter((e) => !e.accountNumber).length,
  };
}

export function EmployeesView({ employees, organizations, designations, isBoss, toast }: {
  employees: SalaryEmployee[]; organizations: string[]; designations: string[]; isBoss: boolean; toast?: string;
}) {
  const at = useSearchParams();
  const [q, setQ] = useState("");
  const [editEmp, setEditEmp] = useState<SalaryEmployee | "new" | null>(null);
  const [timelineEmp, setTimelineEmp] = useState<SalaryEmployee | null>(null);
  const [deleteEmp, setDeleteEmp] = useState<SalaryEmployee | null>(null);
  const [busy, startBusy] = useTransition();
  const [busyLabel, setBusyLabel] = useState("");

  const units = useMemo(
    () => groupByOrgDesig(employees, (e) => e.organization, (e) => e.designation).orgGroups,
    [employees],
  );
  // Both are read back against what exists: the last man moved out of a
  // unit, or a job renamed, must not leave an address pointing at nothing.
  const unit = units.find((u) => u.org === at.get("unit")) ?? null;
  const desig = unit?.desigGroups.some(([d]) => d === at.get("desig")) ? at.get("desig") : null;

  const go = (nextUnit: string | null, nextDesig: string | null = null) => {
    const p = new URLSearchParams();
    if (nextUnit) p.set("unit", nextUnit);
    if (nextDesig) p.set("desig", nextDesig);
    const url = `/salary${p.size ? `?${p}` : ""}`;
    // Entering or leaving a unit is a step Back should undo. Flicking
    // between jobs inside it is not worth a step each.
    if (nextUnit && nextUnit === unit?.org) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
    setQ("");
  };

  const act = (label: string, action: (fd: FormData) => Promise<void>, fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fd.set("return_page", "employees");
    fd.set("return_unit", at.get("unit") ?? "");
    fd.set("return_desig", at.get("desig") ?? "");
    setBusyLabel(label);
    startBusy(async () => { await action(fd); });
  };

  /**
   * Two active people on one bank account are nearly always one person
   * entered twice, and a batch pays both. Said on the row, because the
   * two entries are rarely next to each other.
   */
  const sharesAccount = useMemo(() => {
    const byAc = new Map<string, SalaryEmployee[]>();
    for (const e of employees) {
      const ac = (e.accountNumber ?? "").trim();
      if (!ac || !e.isActive) continue;
      byAc.set(ac, [...(byAc.get(ac) ?? []), e]);
    }
    const out = new Map<string, string>();
    for (const list of byAc.values()) {
      if (list.length < 2) continue;
      for (const e of list) out.set(e.id, list.filter((x) => x.id !== e.id).map((x) => x.name).join(", "));
    }
    return out;
  }, [employees]);

  const needle = q.trim().toLowerCase();
  const found = needle
    ? employees.filter((e) => [e.name, e.fatherName, e.phone, e.accountNumber, e.designation, e.organization]
        .some((v) => (v ?? "").toLowerCase().includes(needle)))
    : [];

  const table = (groups: PeopleGroup[]) => (
    <PeopleTable
      groups={groups}
      sharesAccount={sharesAccount}
      isBoss={isBoss}
      onEdit={setEditEmp}
      onTimeline={setTimelineEmp}
      onDelete={setDeleteEmp}
      onToggle={(e) => act(e.isActive ? "Deactivating…" : "Activating…", toggleSalaryEmployeeAction, { id: e.id, active: e.isActive ? "0" : "1" })}
    />
  );

  const u = unit ? figures(unit.desigGroups.flatMap(([, l]) => l)) : null;

  return (
    <div>
      <Styles />
      <FinanceLoadingOverlay show={busy} label={busyLabel} />

      {unit && (
        <button type="button" className="sl-back" onClick={() => go(null)}>← All units</button>
      )}
      <Hero
        icon={unit ? "" : "👥"}
        title={unit ? unitName(unit.org) : "Employees"}
        subtitle={unit && u
          ? [
              people(u.active),
              u.inactive ? `${u.inactive} inactive` : "",
              u.fixed ? `${inr(u.fixed)} fixed a month` : "",
              u.daily ? `${u.daily} on daily pay` : "",
              u.noBank ? `${u.noBank} without a bank account` : "",
            ].filter(Boolean).join("  ·  ")
          : "Choose a unit to see the people in it."}
        toast={toast}
        right={<>
          {!unit && <SalaryImportButton />}
          <button type="button" onClick={() => setEditEmp("new")} style={btnPrimary}>＋ Add employee</button>
        </>}
      />

      {employees.length === 0 ? (
        <Empty>No employees yet — ＋ Add employee to start.</Empty>
      ) : (
        <>
          <div className="sl-bar">
            {unit && units.length > 1 && (
              <nav className="sl-tabs" aria-label="Units">
                {units.map((x) => (
                  <button key={x.org} type="button" className="sl-tab" aria-current={x.org === unit.org ? "page" : undefined} onClick={() => go(x.org)}>
                    {unitName(x.org)} <span>{x.count}</span>
                  </button>
                ))}
              </nav>
            )}
            <div className="sl-search">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search all units: name, father, phone, account…" aria-label="Search all units" />
              {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search">✕</button>}
            </div>
          </div>

          {needle ? (
            found.length === 0 ? <Empty>No employee matches &ldquo;{q}&rdquo; in any unit.</Empty> : (
              <>
                <p className="sl-found">{found.length} found across all units</p>
                {table(groupByOrgDesig(found, (e) => e.organization, (e) => e.designation).orgGroups.map((g) => ({
                  key: g.org, title: unitName(g.org), list: g.desigGroups.flatMap(([, l]) => l), showJob: true,
                })))}
              </>
            )
          ) : unit ? (
            <div className="sl-wrap">
              <div className="sl-split">
                <nav className="sl-rail" aria-label="Designations">
                  <div className="sl-rail-head">Designation</div>
                  <RailItem label="All" n={unit.count} on={!desig} onClick={() => go(unit.org)} />
                  {unit.desigGroups.map(([d, l]) => (
                    <RailItem key={d} label={jobName(d)} n={l.length} on={desig === d} onClick={() => go(unit.org, d)} />
                  ))}
                </nav>
                <div className="sl-main">
                  {table(unit.desigGroups
                    .filter(([d]) => !desig || d === desig)
                    .map(([d, l]) => ({ key: d, title: jobName(d), list: l, showJob: false })))}
                </div>
              </div>
            </div>
          ) : (
            <UnitsHome employees={employees} units={units} onOpen={(org) => go(org)} />
          )}
        </>
      )}

      {editEmp && (
        <EmployeeModal
          emp={editEmp === "new" ? null : editEmp}
          startUnit={unit && unit.org !== NO_ORG ? unit.org : ""}
          startDesig={desig && desig !== NO_DESIG ? desig : ""}
          organizations={organizations} designations={designations} onClose={() => setEditEmp(null)}
        />
      )}
      {timelineEmp && <EmployeeTimelineModal emp={timelineEmp} onClose={() => setTimelineEmp(null)} />}
      {deleteEmp && (
        <DeleteDialog
          emp={deleteEmp}
          onClose={() => setDeleteEmp(null)}
          onConfirm={() => { act("Deleting…", deleteSalaryEmployeeAction, { id: deleteEmp.id }); setDeleteEmp(null); }}
        />
      )}
    </div>
  );
}

/* ── The units ─────────────────────────────────────────────────────── */

function UnitsHome({ employees, units, onOpen }: { employees: SalaryEmployee[]; units: Unit[]; onOpen: (org: string) => void }) {
  const all = figures(employees);
  return (
    <>
      <div className="sl-cards">
        {units.map((x) => {
          const list = x.desigGroups.flatMap(([, l]) => l);
          const f = figures(list);
          const jobs = [...x.desigGroups].sort((a, b) => b[1].length - a[1].length);
          return (
            <button key={x.org} type="button" className="sl-card" onClick={() => onOpen(x.org)}>
              <span className="sl-card-top">
                <span className="sl-num" aria-hidden>{unitNumber(x.org) ?? unitName(x.org).charAt(0)}</span>
                <span className="sl-card-name">{unitName(x.org)}</span>
                <span className="sl-card-go" aria-hidden>→</span>
              </span>
              <span className="sl-card-count"><b>{f.active}</b> {f.active === 1 ? "employee" : "employees"}{f.inactive > 0 && <i> · {f.inactive} inactive</i>}</span>
              <span className="sl-card-jobs">
                {jobs.slice(0, 4).map(([d, l]) => (
                  <span key={d}><span>{jobName(d)}</span><b>{l.length}</b></span>
                ))}
                {jobs.length > 4 && <em>and {jobs.length - 4} more designation{jobs.length === 5 ? "" : "s"}</em>}
              </span>
              <span className="sl-card-foot">
                {f.fixed > 0 && <span>{inr(f.fixed)} <i>fixed a month</i></span>}
                {f.daily > 0 && <span>{f.daily} <i>on daily pay</i></span>}
                {f.noBank > 0 && <span className="sl-bad">{f.noBank} without a bank account</span>}
              </span>
            </button>
          );
        })}
      </div>
      <dl className="sl-totals">
        <div><dt>All units</dt><dd>{people(all.active)}</dd></div>
        <div><dt>Fixed salaries</dt><dd>{inr(all.fixed)} a month</dd></div>
        <div><dt>PF</dt><dd>{all.pf} enrolled</dd></div>
        <div><dt>ESI</dt><dd>{all.esi} enrolled</dd></div>
        <div><dt>No bank account</dt><dd className={all.noBank ? "sl-bad" : ""}>{all.noBank || "None"}</dd></div>
      </dl>
    </>
  );
}

function RailItem({ label, n, on, onClick }: { label: string; n: number; on: boolean; onClick: () => void }) {
  return (
    <button type="button" className="sl-rail-item" aria-current={on ? "true" : undefined} onClick={onClick}>
      <span>{label}</span><b>{n}</b>
    </button>
  );
}

/* ── The people ────────────────────────────────────────────────────── */

type PeopleGroup = { key: string; title: string; list: SalaryEmployee[]; showJob: boolean };

function PeopleTable({ groups, sharesAccount, isBoss, onEdit, onTimeline, onDelete, onToggle }: {
  groups: PeopleGroup[]; sharesAccount: Map<string, string>; isBoss: boolean;
  onEdit: (e: SalaryEmployee) => void; onTimeline: (e: SalaryEmployee) => void;
  onDelete: (e: SalaryEmployee) => void; onToggle: (e: SalaryEmployee) => void;
}) {
  return (
    <div className="sl-table">
      <table>
        <thead>
          <tr><th>Employee</th><th>Father / husband</th><th>Salary</th><th>Bank</th><th>PF / ESI</th><th aria-label="Actions" /></tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <Fragment key={g.key}>
              <tr className="sl-cap"><td colSpan={6}>{g.title} <span>{g.list.length}</span></td></tr>
              {g.list.map((e) => {
                const twin = sharesAccount.get(e.id);
                // The bank's name for him, only when it is not simply his name.
                const benef = (e.beneficiaryName ?? "").trim();
                const showBenef = benef && !e.name.trim().toUpperCase().startsWith(benef.toUpperCase());
                return (
                  <tr key={e.id} className={e.isActive ? undefined : "sl-off"}>
                    <td>
                      <b className="sl-name">{e.name}{!e.isActive && <i className="sl-tag">Inactive</i>}</b>
                      <small>{[g.showJob ? e.designation : null, e.phone].filter(Boolean).join(" · ") || "No phone"}</small>
                    </td>
                    <td className="sl-father">{e.fatherName || <span className="sl-none">Not entered</span>}</td>
                    <td className="sl-pay">
                      {e.salaryType === "variable" ? inr(e.dailySalary ?? 0) : inr(e.monthlySalary)}
                      <small>{e.salaryType === "variable" ? "per day" : "per month"}</small>
                    </td>
                    <td>
                      {e.accountNumber ? (
                        <>
                          <span className="sl-ac">{e.accountNumber}</span>
                          <small>{[e.bankName, e.ifsc, showBenef ? benef : null].filter(Boolean).join(" · ")}</small>
                        </>
                      ) : <span className="sl-bad">No bank account</span>}
                      {twin && <small className="sl-bad">Same account as {twin}. Entered twice?</small>}
                    </td>
                    <td className="sl-tags">
                      {e.pfEnabled && <i className="sl-tag">PF {e.pfPercent}%</i>}
                      {e.esiEnabled && <i className="sl-tag">ESI {e.esiPercent}%</i>}
                      {!e.pfEnabled && !e.esiEnabled && <span className="sl-none">—</span>}
                    </td>
                    <td className="sl-acts">
                      <button type="button" onClick={() => onEdit(e)} style={{ ...btnGhost, padding: "6px 13px" }}>Edit</button>
                      <RowMenu
                        name={e.name}
                        items={[
                          ...(isBoss ? [{ label: "Change history", run: () => onTimeline(e) }] : []),
                          { label: e.isActive ? "Deactivate" : "Activate again", run: () => onToggle(e) },
                          ...(isBoss ? [{ label: "Delete…", danger: true, run: () => onDelete(e) }] : []),
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The rarely-used actions, behind one ⋯.
 *
 * Four buttons on each of 76 rows was the loudest thing on the page, and
 * one of them deletes a man. Drawn on <body> at a fixed spot because the
 * table scrolls sideways, and a box that scrolls also clips.
 */
function RowMenu({ name, items }: { name: string; items: Array<{ label: string; danger?: boolean; run: () => void }> }) {
  const [spot, setSpot] = useState<{ top: number; right: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!spot) return;
    const shut = () => setSpot(null);
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !btn.current?.contains(t)) shut();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { shut(); btn.current?.focus(); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", shut, true);
    window.addEventListener("resize", shut);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", shut, true);
      window.removeEventListener("resize", shut);
    };
  }, [spot]);

  const toggle = () => {
    if (spot) { setSpot(null); return; }
    const r = btn.current!.getBoundingClientRect();
    const tall = items.length * 38 + 12;
    setSpot({
      top: r.bottom + 4 + tall > window.innerHeight ? r.top - 4 - tall : r.bottom + 4,
      right: document.documentElement.clientWidth - r.right,
    });
  };

  return (
    <>
      <button ref={btn} type="button" className="sl-dots" onClick={toggle} aria-haspopup="menu" aria-expanded={!!spot} aria-label={`More for ${name}`}>⋯</button>
      {spot && createPortal(
        <div ref={box} className="sl-menu" role="menu" style={spot}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" className={it.danger ? "sl-bad" : undefined} onClick={() => { setSpot(null); it.run(); }}>{it.label}</button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

function DeleteDialog({ emp, onClose, onConfirm }: { emp: SalaryEmployee; onClose: () => void; onConfirm: () => void }) {
  return (
    <div className="sl-veil" onMouseDown={onClose}>
      <div className="sl-dialog" role="alertdialog" aria-label={`Delete ${emp.name}`} onMouseDown={(e) => e.stopPropagation()}>
        <h2>Delete {emp.name}?</h2>
        <p>
          {[emp.fatherName && `Father / husband: ${emp.fatherName}`, emp.designation, emp.organization].filter(Boolean).join(" · ")}
        </p>
        <p>All of this person&apos;s salary records are deleted too, and this cannot be undone. If they have only left, use Deactivate instead.</p>
        <div>
          <button type="button" onClick={onClose} style={btnGhost}>Cancel</button>
          <button type="button" onClick={onConfirm} style={{ ...btnPrimary, background: "#b91c1c" }}>Delete</button>
        </div>
      </div>
    </div>
  );
}

/* ── Styles ────────────────────────────────────────────────────────── */

/** One accent (gold), red only for something wrong, no icons in rows. */
function Styles() {
  return (
    <style>{`
.sl-bad { color: #b91c1c; font-weight: 700; }
.sl-none { color: var(--muted-light); }
.sl-back {
  border: none; background: none; padding: 4px 0; margin: 0 0 8px; cursor: pointer;
  font: inherit; font-size: 13px; font-weight: 700; color: var(--gold-dark);
}
.sl-back:hover { text-decoration: underline; }

.sl-bar { display: flex; align-items: center; gap: 12px 16px; flex-wrap: wrap; margin-bottom: 16px; }
.sl-search { position: relative; flex: 1 1 280px; max-width: 420px; }
.sl-search input {
  width: 100%; padding: 10px 34px 10px 13px; font: inherit; font-size: 13.5px;
  color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 9px;
}
.sl-search button {
  position: absolute; right: 5px; top: 50%; transform: translateY(-50%);
  border: none; background: none; cursor: pointer; padding: 6px 8px; color: var(--muted); font-size: 12px;
}
.sl-tabs { display: flex; gap: 2px; padding: 3px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); overflow-x: auto; }
.sl-tab {
  border: none; background: none; cursor: pointer; white-space: nowrap; padding: 8px 14px; border-radius: 7px;
  font: inherit; font-size: 12.5px; font-weight: 700; color: var(--muted);
}
.sl-tab span { font-weight: 600; opacity: .75; margin-left: 3px; }
.sl-tab:hover { color: var(--text); }
.sl-tab[aria-current] { background: var(--surface); color: var(--text); box-shadow: var(--shadow); }
.sl-found { margin: 0 0 10px; font-size: 12.5px; color: var(--muted); }

/* Units */
.sl-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(255px, 1fr)); gap: 16px; }
.sl-card {
  display: flex; flex-direction: column; text-align: left; cursor: pointer; font: inherit; color: var(--text);
  padding: 18px 18px 14px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface);
  box-shadow: var(--shadow); transition: border-color .14s, box-shadow .14s;
}
.sl-card:hover, .sl-card:focus-visible { border-color: var(--gold); box-shadow: var(--shadow-md); outline: none; }
.sl-card-top { display: flex; align-items: center; gap: 11px; }
.sl-num {
  flex: 0 0 auto; width: 38px; height: 38px; display: grid; place-items: center; border-radius: 10px;
  background: var(--gold-subtle); color: var(--gold-dark); font-size: 18px; font-weight: 800;
}
.sl-card-name { flex: 1; min-width: 0; font-size: 15px; font-weight: 800; letter-spacing: -.01em; }
.sl-card-go { color: var(--muted-light); font-size: 17px; transition: color .14s; }
.sl-card:hover .sl-card-go { color: var(--gold-dark); }
.sl-card-count { margin: 16px 0 12px; font-size: 13px; color: var(--muted); }
.sl-card-count b { font-size: 30px; font-weight: 800; letter-spacing: -.02em; color: var(--text); margin-right: 3px; }
.sl-card i { font-style: normal; color: var(--muted); font-weight: 500; }
.sl-card-jobs { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; margin-bottom: 14px; }
.sl-card-jobs > span { display: flex; justify-content: space-between; gap: 10px; }
.sl-card-jobs > span > span { color: var(--muted); }
.sl-card-jobs em { font-style: normal; font-size: 12px; color: var(--muted-light); }
.sl-card-foot {
  margin-top: auto; padding-top: 12px; border-top: 1px solid var(--border-light);
  display: flex; flex-direction: column; gap: 3px; font-size: 12.5px; font-weight: 700;
}
.sl-totals {
  display: flex; flex-wrap: wrap; gap: 14px 40px; margin: 20px 0 0; padding: 14px 18px;
  border: 1px solid var(--border); border-radius: 12px; background: var(--bg);
}
.sl-totals dt { font-size: 11.5px; color: var(--muted); }
.sl-totals dd { margin: 2px 0 0; font-size: 14px; font-weight: 800; }

/* One unit. The container is only this box, never the page: a container
   is what position:fixed measures from, and the dialogs must not. */
.sl-wrap { container-type: inline-size; }
.sl-split { display: grid; grid-template-columns: 212px minmax(0, 1fr); gap: 18px; align-items: start; }
.sl-rail {
  position: sticky; top: 74px; max-height: calc(100vh - 92px); overflow-y: auto;
  padding: 6px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface);
}
.sl-rail-head { padding: 8px 10px 6px; font-size: 11.5px; font-weight: 700; color: var(--muted); }
.sl-rail-item {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%;
  padding: 9px 10px; border: none; border-radius: 8px; background: none; cursor: pointer; text-align: left;
  font: inherit; font-size: 12.5px; font-weight: 600; color: var(--text);
}
.sl-rail-item b { font-weight: 700; color: var(--muted); font-variant-numeric: tabular-nums; }
.sl-rail-item:hover { background: var(--bg); }
.sl-rail-item[aria-current] { background: var(--gold-subtle); font-weight: 800; }
.sl-rail-item[aria-current] b { color: var(--gold-dark); }
@container (max-width: 860px) {
  .sl-split { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .sl-rail { position: static; max-height: none; display: flex; gap: 4px; overflow-x: auto; scrollbar-width: thin; }
  .sl-rail-head { display: none; }
  .sl-rail-item { width: auto; flex: 0 0 auto; white-space: nowrap; }
}

.sl-table { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow-x: auto; }
/* Fixed widths: with automatic ones every column shifted sideways each
   time another designation was picked. */
.sl-table table { width: 100%; min-width: 700px; border-collapse: collapse; table-layout: fixed; }
.sl-table th:nth-child(1) { width: 22%; }
.sl-table th:nth-child(2) { width: 17%; }
.sl-table th:nth-child(3) { width: 12.5%; }
.sl-table th:nth-child(4) { width: 21%; }
.sl-table th:nth-child(5) { width: 11.5%; }
.sl-table th:nth-child(6) { width: 16%; }
.sl-table th {
  padding: 11px 14px; text-align: left; white-space: nowrap; background: var(--bg);
  font-size: 11.5px; font-weight: 700; color: var(--muted); border-bottom: 1px solid var(--border);
}
.sl-table td { padding: 11px 14px; font-size: 13px; vertical-align: top; overflow-wrap: break-word; border-bottom: 1px solid var(--border-light); }
.sl-table tbody tr:last-child td { border-bottom: none; }
.sl-table tbody tr:not(.sl-cap):hover td { background: var(--surface-alt); }
.sl-table small { display: block; margin-top: 2px; font-size: 11.5px; color: var(--muted); }
.sl-table small.sl-bad { color: #b91c1c; }
.sl-cap td { padding: 9px 14px !important; background: var(--bg); font-size: 12px !important; font-weight: 800; }
.sl-cap span { font-weight: 600; color: var(--muted); margin-left: 4px; }
.sl-name { font-weight: 700; }
.sl-father { font-weight: 600; }
.sl-pay { white-space: nowrap; font-weight: 700; font-variant-numeric: tabular-nums; }
.sl-pay small { font-weight: 500; }
.sl-ac { font-variant-numeric: tabular-nums; }
.sl-tag {
  display: inline-block; margin: 0 5px 4px 0; padding: 2px 7px; border: 1px solid var(--border); border-radius: 6px;
  font-style: normal; font-size: 11px; font-weight: 600; color: var(--muted); white-space: nowrap;
}
.sl-name .sl-tag { margin: 0 0 0 7px; }
.sl-off td:not(.sl-acts) { opacity: .55; }
.sl-acts { text-align: right; white-space: nowrap; }
.sl-dots {
  margin-left: 6px; width: 34px; height: 32px; border: 1px solid transparent; border-radius: 8px; background: none;
  cursor: pointer; font-size: 17px; line-height: 1; color: var(--muted); vertical-align: middle;
}
.sl-dots:hover, .sl-dots[aria-expanded="true"] { background: var(--bg); border-color: var(--border); color: var(--text); }
.sl-menu {
  position: fixed; z-index: 3000; min-width: 170px; padding: 6px; border: 1px solid var(--border);
  border-radius: 11px; background: var(--surface); box-shadow: var(--shadow-lg);
}
.sl-menu button {
  display: block; width: 100%; height: 38px; padding: 0 11px; border: none; border-radius: 7px; background: none;
  text-align: left; cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; color: var(--text);
}
.sl-menu button.sl-bad { color: #b91c1c; }
.sl-menu button:hover, .sl-menu button:focus-visible { background: var(--bg); }

.sl-veil { position: fixed; inset: 0; z-index: 4000; display: grid; place-items: center; padding: 16px; background: rgba(15,23,42,.55); }
.sl-dialog { width: min(440px, 100%); padding: 22px 24px; border-radius: 14px; background: var(--surface); box-shadow: 0 26px 60px rgba(0,0,0,.35); }
.sl-dialog h2 { margin: 0 0 8px; font-size: 17px; font-weight: 800; }
.sl-dialog p { margin: 0 0 10px; font-size: 13px; line-height: 1.55; color: var(--muted); }
.sl-dialog div { display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px; }
`}</style>
  );
}
