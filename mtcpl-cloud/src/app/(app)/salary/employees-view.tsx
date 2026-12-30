"use client";

/**
 * Employees — the master list, one unit at a time.
 *
 * Daksh, Dec 2026: "it's confusing, all unit employees on one screen.
 * First we will show units, then click on one unit and it will show only
 * that unit's employees … on the left side show designation wise."
 *
 *   /salary                       → the units, as a list
 *   /salary?unit=…                → that unit: jobs down the left, people right
 *   /salary?unit=…&desig=…        → one job in that unit
 *   a row                         → that person's own page, /salary/employee/…
 *
 * Unit and job live in the ADDRESS, not in state. The browser's Back
 * button then walks out the way you walked in, and a save — which
 * redirects through the server — comes back to the same unit and job
 * (`act` carries both).
 *
 * Search always looks across every unit. Somebody searching a name does
 * not necessarily know which unit the man is in, and "no match" when he
 * is one unit over would be a lie.
 */

import { Fragment, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FinanceLoadingOverlay } from "@/components/finance-loading-overlay";
import { unitNumber } from "@/lib/salary-units";
import { KEEP_YOUR_PLACE_CSS, useKeepYourPlace } from "@/lib/use-keep-your-place";
import { NO_DESIG, NO_ORG } from "./_ui/salary-ui";
import { Confirm, RailItem, Refusal, RowMenu, SalaryStyles, hold, keptView, useNoteView, useStay } from "./_ui/salary-parts";
import {
  Empty, Hero, btnGhost, btnPrimary, groupByOrgDesig, inr, people,
} from "./salary-client";
import { SalaryImportButton } from "./salary-import";
import { EmployeeSheet } from "./employee-sheet";
import { deleteSalaryEmployeeAction, toggleSalaryEmployeeAction, upsertSalaryEmployeeAction } from "./actions";
import type { SalaryEmployee } from "./salary-types";

type Unit = ReturnType<typeof groupByOrgDesig<SalaryEmployee>>["orgGroups"][number];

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

export function EmployeesView({ employees, advances, organizations, designations, isBoss, toast }: {
  employees: SalaryEmployee[];
  /** Advance still to be cut, for those who have any. */
  advances: Record<string, number>;
  organizations: string[]; designations: string[]; isBoss: boolean; toast?: string;
}) {
  const at = useSearchParams();
  const [q, setQ] = useState(() => keptView<string>("employees") ?? "");
  useNoteView("employees", q);
  const [editEmp, setEditEmp] = useState<SalaryEmployee | "new" | null>(null);
  const [deleteEmp, setDeleteEmp] = useState<SalaryEmployee | null>(null);
  const [busy, startBusy] = useTransition();
  const [busyLabel, setBusyLabel] = useState("");
  useStay(busy, toast);
  const { onOpen } = useKeepYourPlace("salary-people", "data-row");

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

  const act = (label: string, action: (fd: FormData) => Promise<void>, fields: Record<string, string> | FormData) => {
    const fd = fields instanceof FormData ? fields : new FormData();
    if (!(fields instanceof FormData)) for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fd.set("return_page", "employees");
    fd.set("return_unit", at.get("unit") ?? "");
    fd.set("return_desig", at.get("desig") ?? "");
    setBusyLabel(label);
    hold();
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
      advances={advances}
      onOpen={onOpen}
      isBoss={isBoss}
      onEdit={setEditEmp}
      onDelete={setDeleteEmp}
      onToggle={(e) => act(e.isActive ? "Deactivating…" : "Activating…", toggleSalaryEmployeeAction, { id: e.id, active: e.isActive ? "0" : "1" })}
    />
  );

  const u = unit ? figures(unit.desigGroups.flatMap(([, l]) => l)) : null;

  return (
    <div>
      <SalaryStyles />
      <style>{KEEP_YOUR_PLACE_CSS}</style>
      <FinanceLoadingOverlay show={busy} label={busyLabel} />
      <Refusal toast={toast} />

      {unit && (
        <button type="button" className="sl-back" onClick={() => go(null)}>← All units</button>
      )}
      <Hero
        icon=""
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
            <UnitsHome units={units} onOpen={(org) => go(org)} />
          )}
        </>
      )}

      {editEmp && (
        <EmployeeSheet
          emp={editEmp === "new" ? null : editEmp}
          startUnit={unit && unit.org !== NO_ORG ? unit.org : ""}
          startDesig={desig && desig !== NO_DESIG ? desig : ""}
          organizations={organizations} designations={designations} onClose={() => setEditEmp(null)}
          onSave={(fd) => { setEditEmp(null); act("Saving…", upsertSalaryEmployeeAction, fd); }}
        />
      )}
      {deleteEmp && (
        <Confirm
          title={`Delete ${deleteEmp.name}?`} yes="Delete" danger
          onClose={() => setDeleteEmp(null)}
          onYes={() => { act("Deleting…", deleteSalaryEmployeeAction, { id: deleteEmp.id }); setDeleteEmp(null); }}
        >
          <p>{[deleteEmp.fatherName && `Father / husband: ${deleteEmp.fatherName}`, deleteEmp.designation, deleteEmp.organization].filter(Boolean).join(" · ")}</p>
          <p>All of this person&apos;s salary records are deleted too, and this cannot be undone. If they have only left, use Deactivate instead.</p>
        </Confirm>
      )}
    </div>
  );
}

/* ── The units ─────────────────────────────────────────────────────── */

/** Only the names and how many. Daksh: "this page should only show list
 *  view, not whole KPI card of all info." */
function UnitsHome({ units, onOpen }: { units: Unit[]; onOpen: (org: string) => void }) {
  return (
    <div className="sl-list">
      {units.map((x) => {
        const f = figures(x.desigGroups.flatMap(([, l]) => l));
        return (
          <button key={x.org} type="button" className="sl-row" onClick={() => onOpen(x.org)}>
            <span className="sl-num" aria-hidden>{unitNumber(x.org) ?? unitName(x.org).charAt(0)}</span>
            <span className="sl-row-name">{unitName(x.org)}</span>
            <span className="sl-row-n">{people(f.active)}</span>
            <span className="sl-row-go" aria-hidden>→</span>
          </button>
        );
      })}
    </div>
  );
}

/* ── The people ────────────────────────────────────────────────────── */

type PeopleGroup = { key: string; title: string; list: SalaryEmployee[]; showJob: boolean };

function PeopleTable({ groups, sharesAccount, advances, isBoss, onOpen, onEdit, onDelete, onToggle }: {
  groups: PeopleGroup[]; sharesAccount: Map<string, string>; advances: Record<string, number>; isBoss: boolean;
  onOpen: (id: string) => void; onEdit: (e: SalaryEmployee) => void;
  onDelete: (e: SalaryEmployee) => void; onToggle: (e: SalaryEmployee) => void;
}) {
  const router = useRouter();
  /** Anywhere on the row opens the person, unless something on it was
   *  pressed or an account number is being selected to copy. */
  const open = (ev: React.MouseEvent, id: string) => {
    if ((ev.target as Element).closest("a, button") || window.getSelection()?.toString()) return;
    onOpen(id);
    router.push(`/salary/employee/${id}`);
  };
  return (
    <div className="sl-table sl-people">
      <table>
        <thead>
          <tr><th>Employee</th><th>Father / husband</th><th>Salary</th><th>Bank</th><th>PF / ESI / TDS</th><th aria-label="Actions" /></tr>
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
                  <tr key={e.id} data-row={e.id} className={e.isActive ? undefined : "sl-off"} onClick={(ev) => open(ev, e.id)}>
                    <td>
                      <b className="sl-name"><Link className="sl-open" href={`/salary/employee/${e.id}`} onClick={() => onOpen(e.id)}>{e.name}</Link>{!e.isActive && <i className="sl-tag">Inactive</i>}</b>
                      <small>{[g.showJob ? e.designation : null, e.phone].filter(Boolean).join(" · ") || "No phone"}</small>
                    </td>
                    <td className="sl-father">{e.fatherName || <span className="sl-none">Not entered</span>}</td>
                    <td className="sl-pay">
                      {e.salaryType === "variable" ? inr(e.dailySalary ?? 0) : inr(e.monthlySalary)}
                      <small>{e.salaryType === "variable" ? "per day" : "per month"}</small>
                      {advances[e.id] > 0 && <small className="sl-wait">Advance <span style={{ whiteSpace: "nowrap" }}>{inr(advances[e.id])}</span></small>}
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
                      {e.tdsEnabled && <i className="sl-tag">TDS {e.tdsPercent}%</i>}
                      {!e.pfEnabled && !e.esiEnabled && !e.tdsEnabled && <span className="sl-none">—</span>}
                    </td>
                    <td className="sl-acts">
                      <button type="button" onClick={() => onEdit(e)} style={{ ...btnGhost, padding: "6px 13px" }}>Edit</button>
                      <RowMenu
                        name={e.name}
                        items={[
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
