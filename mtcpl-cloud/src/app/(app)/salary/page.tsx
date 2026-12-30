/**
 * Employees department — Employees page (the master list). Mig 189 + 193 + 194.
 * Sibling pages: /salary/employee/[id] (one person) · /salary/pay (batches).
 */

import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { advanceDue, canUseSalary } from "@/lib/salary-permissions";
import { loadAdvanceStandings, loadEmployees, orgOptions, desigOptions } from "./_data";
import { EmployeesView } from "./employees-view";
import { MigrationBanner } from "./_migration-banner";

export const dynamic = "force-dynamic";

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<{ toast?: string }> }) {
  const { profile } = await requireAuth();
  if (!canUseSalary(profile)) redirect("/");
  const sp = await searchParams;
  const admin = createAdminSupabaseClient();
  const [{ employees, needsMigration, needs193 }, standings] = await Promise.all([loadEmployees(admin), loadAdvanceStandings(admin)]);

  return (
    <section className="page-card">
      <MigrationBanner needsMigration={needsMigration} needs193={needs193} />
      <EmployeesView
        employees={employees}
        advances={Object.fromEntries([...standings].map(([id, a]) => [id, advanceDue(a)]))}
        organizations={orgOptions(employees)}
        designations={desigOptions(employees)}
        isBoss={profile.role === "owner" || profile.role === "developer"}
        toast={sp.toast}
      />
    </section>
  );
}
