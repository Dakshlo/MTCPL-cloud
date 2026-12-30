/**
 * One employee: their details, advances, every month's salary, what was
 * changed and by whom, and their ID card.
 *
 * ?month=…&batch=… is there when the page was opened from Pay salary, so
 * the way back leads to that batch.
 */

import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canUseSalary } from "@/lib/salary-permissions";
import { desigOptions, loadEmployees, loadPerson, orgOptions } from "../../_data";
import { PersonView } from "../../person-view";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default async function PersonPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ month?: string; batch?: string; toast?: string }>;
}) {
  const { profile } = await requireAuth();
  if (!canUseSalary(profile)) redirect("/");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const admin = createAdminSupabaseClient();
  const isBoss = profile.role === "owner" || profile.role === "developer";

  const [person, { employees }] = await Promise.all([
    UUID.test(id) ? loadPerson(admin, id, { id: profile.id, isBoss }) : null,
    loadEmployees(admin),
  ]);
  if (!person) redirect(`/salary?toast=${encodeURIComponent("That employee is no longer here")}`);

  // The squares only; the card draws them itself so they print sharp.
  const { size, data } = QRCode.create(person.cardUrl, { errorCorrectionLevel: "M" }).modules;
  const from = /^\d{4}-\d{2}$/.test(sp.month ?? "") && UUID.test(sp.batch ?? "") ? { month: sp.month!, batch: sp.batch! } : null;

  return (
    <section className="page-card">
      <PersonView
        person={person} qr={{ size, bits: Array.from(data, (b) => (b ? "1" : "0")).join("") }}
        organizations={orgOptions(employees)} designations={desigOptions(employees)}
        isBoss={isBoss} from={from} toast={sp.toast}
      />
    </section>
  );
}
