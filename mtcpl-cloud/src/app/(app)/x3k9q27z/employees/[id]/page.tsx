/**
 * One person on the cash side: what was paid to them in cash, month by month,
 * their advance, and the same timeline the Employees department has.
 */

import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { ledgerScope } from "@/lib/ledger-access";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { allRows, desigOptions, loadPerson, orgOptions } from "../../../salary/_data";
import { payInfoOf, readPerson } from "../_data";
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
  type Other = { id: string; name: string; father_name: string | null; organization: string | null; designation: string | null };
  const [person, book, others] = await Promise.all([
    known ? loadPerson(admin, id, scope === "both", true) : null,
    known ? readPerson(admin, id) : null,
    allRows<Other>((a, b) => admin.from("salary_employees").select("id, name, father_name, organization, designation").order("id").range(a, b)),
  ]);
  if (!person || !book) redirect("/x3k9q27z/employees?toast=Could+not+find+that+employee");

  // Only what this page shows: the bank account stays in Employees.
  return (
    <section className="page-card">
      <CashPersonView
        info={payInfoOf(book, true)} salaryMonths={person.months} advances={person.advances} cash={person.cash} events={person.events} photoUrl={person.photoUrl}
        everyone={others.map((e) => ({ id: e.id, name: e.name, fatherName: e.father_name, organization: e.organization }))}
        organizations={orgOptions(others)} designations={desigOptions(others)} boss={scope === "both"} toast={sp.toast}
      />
    </section>
  );
}
