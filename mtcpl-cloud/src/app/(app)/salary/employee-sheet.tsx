"use client";

/**
 * One employee's details, in a box over whatever page asked for it.
 *
 * Daksh, Dec 2026: "instead of going to that page it should open a pop up
 * of that person … but make the pop up much prominent that user will know
 * what person he is editing."
 *
 * So the name is a band that never scrolls away, with the father's name
 * and the unit beside it (107 people, several sharing a name), and when
 * Pay salary opens it for something missing, those boxes come first, are
 * marked, and the cursor is already in one.
 */

import { useState } from "react";
import { Combobox } from "@/app/(app)/invoicing/_ui/combobox";
import { PF_WAGE_CEILING } from "@/lib/salary-permissions";
import { btnGhost, btnPrimary, inr } from "./salary-client";
import { Veil, Who } from "./_ui/salary-parts";
import type { Missing, SalaryEmployee } from "./salary-types";

export function EmployeeSheet({ emp, startUnit = "", startDesig = "", missing = [], payMonth, organizations, designations, onSave, onClose }: {
  emp: SalaryEmployee | null;
  /** A new employee starts in the unit and job being looked at. */
  startUnit?: string; startDesig?: string;
  /** What Pay salary is waiting for. Those boxes are put first. */
  missing?: Missing[];
  /** Opened from a month's batch: saving works out that month's pay again. */
  payMonth?: string;
  organizations: string[]; designations: string[];
  onSave: (fd: FormData) => void; onClose: () => void;
}) {
  const [organization, setOrganization] = useState(emp ? emp.organization ?? "" : startUnit);
  const [designation, setDesignation] = useState(emp ? emp.designation ?? "" : startDesig);
  const [pfOn, setPfOn] = useState(emp ? emp.pfEnabled : true);
  const [esiOn, setEsiOn] = useState(emp ? emp.esiEnabled : false);
  const [tdsOn, setTdsOn] = useState(emp ? emp.tdsEnabled : false);
  // Not chosen for a new employee: the amount stays shut until it is (Daksh).
  const [type, setType] = useState<"fixed" | "variable" | null>(emp?.salaryType ?? null);
  // Going back to the type on record brings its figure back; the other
  // starts empty, because a month's pay is not a day's.
  const onRecord = (t: "fixed" | "variable") => {
    const n = emp && emp.salaryType === t ? (t === "variable" ? emp.dailySalary : emp.monthlySalary) : null;
    return n ? String(n) : "";
  };
  const [amount, setAmount] = useState(emp ? onRecord(emp.salaryType) : "");
  const choose = (t: "fixed" | "variable") => { setType(t); setAmount(onRecord(t)); };
  // Someone whose salary is not known yet can still have a phone number
  // corrected. Changing how they are paid needs the new amount.
  const canSave = !!type && (amount.trim() !== "" || (!!emp && type === emp.salaryType && !onRecord(type)));

  const needs = (m: Missing) => missing.includes(m);
  const first = missing[0];

  const basic = (
    <section key="basic">
      <h3>Basic details</h3>
      <div className="sl-form">
        <label>Name<input name="name" required defaultValue={emp?.name ?? ""} /></label>
        <label>Father / husband name<input name="father_name" defaultValue={emp?.fatherName ?? ""} /></label>
        <label>Unit<Combobox value={organization} onChange={setOrganization} options={organizations} name="organization" /></label>
        <label>Designation<Combobox value={designation} onChange={setDesignation} options={designations} name="designation" /></label>
        <label>Phone<input name="phone" inputMode="tel" defaultValue={emp?.phone ?? ""} /></label>
        <label>Aadhaar number<input name="aadhaar" inputMode="numeric" maxLength={14} defaultValue={emp?.aadhaar ?? ""} /></label>
        <label>Emergency phone<input name="emergency_phone" inputMode="tel" defaultValue={emp?.emergencyPhone ?? ""} /><small>Printed on the ID card.</small></label>
        <label>Blood group<input name="blood_group" className="caps" maxLength={6} defaultValue={emp?.bloodGroup ?? ""} /><small>Printed on the ID card.</small></label>
        <label>Joined on<input type="date" name="joined_on" defaultValue={emp?.joinedOn ?? ""} /></label>
        <label>Notes<input name="notes" defaultValue={emp?.notes ?? ""} /></label>
      </div>
    </section>
  );

  const salary = (
    <section key="salary" className={needs("salary") ? "need" : undefined}>
      <h3>{needs("salary") ? "Salary is not entered" : "Salary"}</h3>
      <input type="hidden" name="salary_type" value={type ?? "fixed"} />
      <div className="sl-form">
        <div className="sl-either wide" role="radiogroup" aria-label="How they are paid">
          <button type="button" role="radio" aria-checked={type === "fixed"} onClick={() => choose("fixed")}><b>Fixed</b>Same amount every month</button>
          <button type="button" role="radio" aria-checked={type === "variable"} onClick={() => choose("variable")}><b>By days</b>Rate per day × days worked</button>
        </div>
        <label>
          {type === "variable" ? "Salary per day ₹" : "Salary per month ₹"}
          <input
            name={type === "variable" ? "daily_salary" : "monthly_salary"} inputMode="decimal" autoComplete="off"
            className={needs("salary") ? "need" : undefined} autoFocus={first === "salary"} disabled={!type}
            value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={type ? " " : "Choose Fixed or By days first"}
          />
        </label>
        <label>
          Minimum wage ₹ per month
          <input name="min_wage_rate" inputMode="decimal" defaultValue={emp?.minWageRate != null ? String(emp.minWageRate) : ""} />
          <small>Only printed on the wage register. It does not change pay.</small>
        </label>
      </div>
      {payMonth && <p>{payMonth} pay for this person is worked out again when you save.</p>}
    </section>
  );

  const bank = (
    <section key="bank" className={needs("account") || needs("ifsc") ? "need" : undefined}>
      <h3>{needs("account") && needs("ifsc") ? "Bank account and IFSC are missing" : needs("account") ? "Bank account number is missing" : needs("ifsc") ? "IFSC is missing" : "Bank"}</h3>
      <div className="sl-form">
        <label>Account number<input name="account_number" inputMode="numeric" autoComplete="off" className={needs("account") ? "need" : undefined} autoFocus={first === "account"} defaultValue={emp?.accountNumber ?? ""} placeholder=" " /></label>
        <label>IFSC<input name="ifsc" autoComplete="off" className={needs("ifsc") ? "need caps" : "caps"} autoFocus={first === "ifsc"} defaultValue={emp?.ifsc ?? ""} placeholder=" " /></label>
        <label>Bank name<input name="bank_name" defaultValue={emp?.bankName ?? ""} /></label>
        <label>
          Name in the bank
          <input name="beneficiary_name" className="caps" maxLength={20} defaultValue={emp?.beneficiaryName ?? ""} />
          <small>As registered with HDFC, 20 letters at most. Left empty, the employee&apos;s name is used.</small>
        </label>
      </div>
    </section>
  );

  /** Green when on, and its boxes only then. As plain ticks the three looked
   *  the same on or off (Daksh, Dec 2026). */
  const cut = (what: string, on: boolean, set: (v: boolean) => void, boxes: React.ReactNode) => (
    <div className={`sl-cut${on ? " on" : ""}`}>
      <button type="button" role="switch" aria-checked={on} onClick={() => set(!on)}>
        <i aria-hidden /><b>{what}</b><span>{on ? "ON. Cut from every salary" : "Off. Not cut"}</span>
      </button>
      {on && <div className="sl-form">{boxes}</div>}
    </div>
  );

  const cuts = (
    <section key="cuts">
      <h3>PF, ESI and TDS</h3>
      {/* A switch posts nothing, so the answer is carried here. */}
      <input type="hidden" name="pf_enabled" value={pfOn ? "1" : "0"} />
      <input type="hidden" name="esi_enabled" value={esiOn ? "1" : "0"} />
      <input type="hidden" name="tds_enabled" value={tdsOn ? "1" : "0"} />
      {cut("PF", pfOn, setPfOn, <>
        <label>UAN / PF number<input name="uan" defaultValue={emp?.uan ?? ""} /></label>
        <label>PF %<input name="pf_percent" inputMode="decimal" defaultValue={String(emp?.pfPercent ?? 12)} /></label>
      </>)}
      {cut("ESI", esiOn, setEsiOn, <>
        <label>ESI number<input name="esi_number" defaultValue={emp?.esiNumber ?? ""} /></label>
        <label>ESI %<input name="esi_percent" inputMode="decimal" defaultValue={String(emp?.esiPercent ?? 0.75)} /></label>
      </>)}
      {cut("TDS", tdsOn, setTdsOn, <label>TDS %<input name="tds_percent" inputMode="decimal" defaultValue={String(emp?.tdsPercent ?? 10)} /></label>)}
      <p>PF is worked out on {inr(PF_WAGE_CEILING)} at most. ESI and TDS on everything earned.</p>
    </section>
  );

  const wanted = [
    ...(needs("salary") ? [salary] : []),
    ...(needs("account") || needs("ifsc") ? [bank] : []),
  ];
  const parts = [...wanted, ...[basic, salary, bank, cuts].filter((x) => !wanted.includes(x))];

  // A click outside does not close it: half a bank account number is
  // too easy to lose that way, and Cancel is always on screen.
  return (
    <Veil>
      <form
        className="sl-sheet" style={{ width: "min(720px, 100%)" }} role="dialog" aria-modal="true" aria-label={emp ? `Edit ${emp.name}` : "Add employee"} autoComplete="off"
        onSubmit={(e) => { e.preventDefault(); if (canSave) onSave(new FormData(e.currentTarget)); }}
      >
        {emp && <input type="hidden" name="id" value={emp.id} />}
        {emp
          ? <Who doing="Editing employee" name={emp.name} father={emp.fatherName} facts={[emp.organization, emp.designation]} />
          : <Who doing="New employee" name="Add employee" facts={[startUnit, startDesig]} />}
        <div className="sl-sheet-body sl-parts">{parts}</div>
        <footer>
          {canSave ? <span /> : <span className="sl-wait" style={{ fontSize: 12.5, fontWeight: 600 }}>{type ? "Enter the salary to save" : "Choose Fixed or By days to save"}</span>}
          <button type="button" onClick={onClose} style={btnGhost}>Cancel</button>
          <button type="submit" disabled={!canSave} style={{ ...btnPrimary, opacity: canSave ? 1 : 0.5 }}>{emp ? "Save" : "Add employee"}</button>
        </footer>
      </form>
    </Veil>
  );
}
