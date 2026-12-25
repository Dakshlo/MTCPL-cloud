import Link from "next/link";
import { redirect } from "next/navigation";

import { requireAuth } from "@/lib/auth";
import { canAuditGate } from "@/lib/gate-access";
import { loadSuggestions } from "../../_data";
import { ChallanForm } from "../challan-form";
import { ChallanStyles } from "../challan-styles";

export const dynamic = "force-dynamic";
export const metadata = { title: "New challan · MTCPL" };

export default async function NewChallanPage() {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) redirect("/gate");
  const s = await loadSuggestions();
  return (
    <div className="gc">
      <ChallanStyles />
      <div>
        <Link href="/gate/challans" className="gc-back">← Challans</Link>
        <div className="gc-head"><h1>New challan</h1></div>
      </div>
      <ChallanForm parties={s.parties} itemNames={s.items} />
    </div>
  );
}
