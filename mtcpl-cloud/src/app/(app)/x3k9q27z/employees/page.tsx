/**
 * Cash Employees — everybody, with what was paid to them in cash and what is
 * left of their salary. Only for who may open the personal ledger.
 */

import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { ledgerScope } from "@/lib/ledger-access";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { desigOptions, orgOptions } from "../../salary/_data";
import { loadCashPeople, payMonths, usualMonth } from "./_data";
import { CashView } from "./cash-view";

export const dynamic = "force-dynamic";

export default async function CashEmployeesPage({ searchParams }: { searchParams: Promise<{ month?: string; toast?: string }> }) {
  const { profile } = await requireAuth();
  const scope = ledgerScope(profile);
  if (!scope) redirect("/");
  const sp = await searchParams;
  const pay = payMonths();
  // No month after this one: nobody has earned it yet.
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") && sp.month! <= pay[0] ? sp.month! : usualMonth();
  const { people, employees } = await loadCashPeople(createAdminSupabaseClient(), month);
  return (
    <section className="page-card">
      <CashView
        people={people} month={month} payMonths={pay} boss={scope === "both"} toast={sp.toast}
        organizations={orgOptions(employees)} designations={desigOptions(employees)}
      />
    </section>
  );
}
