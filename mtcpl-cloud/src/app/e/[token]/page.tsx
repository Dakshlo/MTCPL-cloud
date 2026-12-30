/**
 * Where the QR on an employee's ID card leads.
 *
 * Someone who runs the Employees department goes straight to that person.
 * Anybody else, a guard or whoever finds a lost card, is told only whether
 * the card is a real one and whom to call: no name, no code, nothing that
 * the photo of a card could be used to look up.
 */

import { redirect } from "next/navigation";
import { getAuthContext } from "@/lib/auth";
import { canUseSalary } from "@/lib/salary-permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata = { title: "MTCPL ID card", robots: { index: false, follow: false } };

export default async function CardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [{ profile }, found] = await Promise.all([
    getAuthContext(),
    /^[0-9a-f]{12}$/.test(token)
      ? createAdminSupabaseClient().from("salary_employees").select("id, is_active").eq("card_token", token).maybeSingle()
      : null,
  ]);
  const card = (found?.data ?? null) as { id: string; is_active: boolean } | null;
  if (card && profile?.is_active && canUseSalary(profile)) redirect(`/salary/employee/${card.id}`);

  const [title, text, tone] = !card
    ? ["Not an MTCPL card", "This code does not belong to any of our ID cards.", "#b91c1c"]
    : card.is_active
      ? ["Valid ID card", "This card belongs to an employee of Mateshwari Temple Construction Pvt. Ltd.", "#15803d"]
      : ["No longer valid", "This person does not work with Mateshwari Temple Construction Pvt. Ltd. any more.", "#b91c1c"];

  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 20, background: "#f4f1ec", color: "#2d2410" }}>
      <div style={{ width: "min(380px, 100%)", padding: "30px 26px 28px", borderRadius: 16, border: "1px solid #e2d9ca", background: "#fff", textAlign: "center" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-dark.png" alt="MTCPL" width={170} height={76} style={{ display: "block", margin: "0 auto 20px" }} />
        <h1 style={{ margin: "0 0 8px", fontSize: 25, fontWeight: 800, color: tone }}>{title}</h1>
        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.55, color: "#5f5240" }}>{text}</p>
        <p style={{ margin: "20px 0 0", paddingTop: 18, borderTop: "1px solid #ede8e0", fontSize: 15, lineHeight: 1.55, color: "#5f5240" }}>
          Found this card? Please call<br />
          <a href="tel:+917597591188" style={{ fontSize: 21, fontWeight: 800, color: "#2d2410" }}>759 759 1188</a>
        </p>
      </div>
    </main>
  );
}
