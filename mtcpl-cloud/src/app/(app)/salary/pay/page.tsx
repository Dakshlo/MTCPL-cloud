/**
 * Employees department — Pay salary page (monthly batches → HDFC CSV → paid).
 * Mig 189 + 193 + 194. ?month=YYYY-MM picks the working month (default: current
 * IST month); &batch=… opens one batch, which the client does without a trip.
 */

import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canUseSalary } from "@/lib/salary-permissions";
import { desigOptions, loadPayMonth, orgOptions } from "../_data";
import { PayView } from "../pay-view";
import { MigrationBanner } from "../_migration-banner";

export const dynamic = "force-dynamic";

function istNow(): Date {
  return new Date(Date.now() + 5.5 * 3600 * 1000);
}

export default async function PaySalaryPage({ searchParams }: { searchParams: Promise<{ month?: string; toast?: string }> }) {
  const { profile } = await requireAuth();
  if (!canUseSalary(profile)) redirect("/");
  const sp = await searchParams;
  const admin = createAdminSupabaseClient();

  const now = istNow();
  const fallback = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const monthYm = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? (sp.month as string) : fallback;
  const monthKey = `${monthYm}-01`;

  const { employees, monthRows, batches, needsMigration, needs193, needs198 } = await loadPayMonth(admin, monthKey);

  return (
    <section className="page-card">
      <MigrationBanner needsMigration={needsMigration} needs193={needs193} needs198={needs198} />
      <PayView
        employees={employees}
        organizations={orgOptions(employees)}
        designations={desigOptions(employees)}
        monthYm={monthYm}
        monthRows={monthRows}
        batches={batches}
        approvalEnabled={!needs198}
        isBoss={profile.role === "owner" || profile.role === "developer"}
        toast={sp.toast}
      />
    </section>
  );
}
