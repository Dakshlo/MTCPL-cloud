/**
 * One person on the cash side: what was paid to them in cash, month by month,
 * their advance, and the same timeline the Employees department has.
 */

import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { ledgerScope } from "@/lib/ledger-access";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { desigOptions, loadEmployees, loadPerson, orgOptions } from "../../../salary/_data";
import { loadPayInfo } from "../_data";
import { CashPersonView } from "../cash-person-view";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default async function CashPersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ toast?: string }> }) {
  const { profile } = await requireAuth();
  const scope = ledgerScope(profile);
  if (!scope) redirect("/");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const admin = createAdminSupabaseClient();
  const known = UUID.test(id);
  const [person, info, { employees }] = await Promise.all([
    known ? loadPerson(admin, id, scope === "both", true) : null,
    known ? loadPayInfo(admin, id, true) : null,
    loadEmployees(admin, true),
  ]);
  if (!person || !info) redirect("/x3k9q27z/employees?toast=Could+not+find+that+employee");

  // Only what this page shows: the bank account stays in Employees.
  return (
    <section className="page-card">
      <CashPersonView
        info={info} salaryMonths={person.months} advances={person.advances} cash={person.cash} events={person.events} photoUrl={person.photoUrl}
        everyone={employees.map((e) => ({ id: e.id, name: e.name, fatherName: e.fatherName, organization: e.organization }))}
        organizations={orgOptions(employees)} designations={desigOptions(employees)} boss={scope === "both"} toast={sp.toast}
      />
    </section>
  );
}
