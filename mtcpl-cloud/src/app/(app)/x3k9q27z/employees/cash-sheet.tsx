"use client";

/**
 * Somebody paid only in cash. Daksh, Jan 2027: "these will be things to ask:
 * name, father name, phone, unit, designation, salary and type like fixed
 * and daily. No other info of bank, ESI, PF and all."
 */

import { useState } from "react";
import { Combobox } from "@/app/(app)/invoicing/_ui/combobox";
import { btnGhost, btnPrimary } from "../../salary/salary-client";
import { Veil, Who } from "../../salary/_ui/salary-parts";
import type { CashWho } from "./types";

const same = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function CashEmployeeSheet({ emp, startUnit = "", startDesig = "", everyone, organizations, designations, onSave, onOpen, onClose }: {
  emp: CashWho | null; startUnit?: string; startDesig?: string;
  /** To notice that somebody is in the list already. */
  everyone: Array<Pick<CashWho, "id" | "name" | "fatherName" | "organization">>;
  organizations: string[]; designations: string[];
  onSave: (fd: FormData) => void; onOpen: (id: string) => void; onClose: () => void;
}) {
  const [name, setName] = useState(emp?.name ?? "");
  const [organization, setOrganization] = useState(emp ? emp.organization ?? "" : startUnit);
  const [designation, setDesignation] = useState(emp ? emp.designation ?? "" : startDesig);
  const [type, setType] = useState<"fixed" | "variable" | null>(emp?.salaryType ?? null);
  const onRecord = (t: "fixed" | "variable") => (emp && emp.salaryType === t && emp.rate ? String(emp.rate) : "");
  const [salary, setSalary] = useState(emp ? onRecord(emp.salaryType) : "");
  const choose = (t: "fixed" | "variable") => { setType(t); setSalary(onRecord(t)); };
  const canSave = !!name.trim() && !!type && Number(salary.replace(/,/g, "")) > 0;
  const twins = name.trim().length > 2 ? everyone.filter((x) => x.id !== emp?.id && same(x.name) === same(name)).slice(0, 4) : [];

  return (
    <Veil>
      <form data-no-progress="1"
        className="sl-sheet" style={{ width: "min(640px, 100%)" }} role="dialog" aria-modal="true" aria-label={emp ? `Edit ${emp.name}` : "Add employee"} autoComplete="off"
        onSubmit={(e) => { e.preventDefault(); if (canSave) onSave(new FormData(e.currentTarget)); }}
      >
        {emp && <input type="hidden" name="id" value={emp.id} />}
        <input type="hidden" name="salary_type" value={type ?? "fixed"} />
        {emp
          ? <Who doing="Editing employee" name={emp.name} father={emp.fatherName} facts={[emp.organization, emp.designation]} />
          : <Who doing="Paid only in cash" name="Add employee" facts={[startUnit, startDesig]} />}
        <div className="sl-sheet-body">
          <div className="sl-form">
            <label>Name<input name="name" required autoFocus={!emp} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>Father / husband name<input name="father_name" defaultValue={emp?.fatherName ?? ""} /></label>
            {twins.length > 0 && (
              <div className="sl-look wide" style={{ margin: 0 }}>
                <b>{twins.length === 1 ? "Somebody with this name is already here" : "People with this name are already here"}</b>
                {twins.map((x) => <div key={x.id}>{[x.fatherName, x.organization].filter(Boolean).join(", ") || x.name}. <button type="button" className="sl-retry" style={{ color: "var(--gold-dark)", fontSize: 13 }} onClick={() => onOpen(x.id)}>Open</button></div>)}
              </div>
            )}
            <label>Unit<Combobox value={organization} onChange={setOrganization} options={organizations} name="organization" /></label>
            <label>Designation<Combobox value={designation} onChange={setDesignation} options={designations} name="designation" /></label>
            <label className="wide">Phone<input name="phone" inputMode="tel" defaultValue={emp?.phone ?? ""} /></label>
            <div className="sl-either wide" role="radiogroup" aria-label="How they are paid">
              <button type="button" role="radio" aria-checked={type === "fixed"} onClick={() => choose("fixed")}><b>Fixed</b>Same amount every month</button>
              <button type="button" role="radio" aria-checked={type === "variable"} onClick={() => choose("variable")}><b>By days</b>Rate per day × days worked</button>
            </div>
            <label className="wide">
              {type === "variable" ? "Salary per day ₹" : "Salary per month ₹"}
              <input name="salary" inputMode="decimal" autoFocus={!!emp && !emp.rate} disabled={!type} value={salary} onChange={(e) => setSalary(e.target.value)} placeholder={type ? " " : "Choose Fixed or By days first"} />
            </label>
          </div>
        </div>
        <footer>
          <span />
          <button type="button" onClick={onClose} style={btnGhost}>Cancel</button>
          <button type="submit" disabled={!canSave} style={{ ...btnPrimary, opacity: canSave ? 1 : 0.5 }}>{emp ? "Save" : "Add employee"}</button>
        </footer>
      </form>
    </Veil>
  );
}
