import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { requireAuth } from "@/lib/auth";
import { canAuditGate } from "@/lib/gate-access";
import { loadChallan, loadSuggestions } from "../../../_data";
import { ChallanForm } from "../../challan-form";
import { ChallanStyles } from "../../challan-styles";

export const dynamic = "force-dynamic";

export default async function EditChallanPage({ params }: { params: Promise<{ id: string }> }) {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) redirect("/gate");
  const { id } = await params;
  const [d, s] = await Promise.all([loadChallan(id), loadSuggestions()]);
  if (!d) notFound();
  if (d.challan.left_at || d.challan.cancelled_at) redirect(`/gate/challans/${id}`);
  return (
    <div className="gc">
      <ChallanStyles />
      <div>
        <Link href={`/gate/challans/${id}`} className="gc-back">← {d.challan.challan_no}</Link>
        <div className="gc-head"><h1>Change challan</h1></div>
      </div>
      <div className="gc-warn">If it is already printed, print it again after saving.</div>
      <ChallanForm challan={d.challan} parties={s.parties} itemNames={s.items} />
    </div>
  );
}
