// One challan: what went, what came back, what is still outside.

import { notFound, redirect } from "next/navigation";

import { requireAuth } from "@/lib/auth";
import { canAuditGate } from "@/lib/gate-access";
import { loadChallan } from "../../_data";
import { ChallanDetail } from "./detail-client";

export const dynamic = "force-dynamic";

export default async function ChallanPage({ params }: { params: Promise<{ id: string }> }) {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) redirect("/gate");
  const { id } = await params;
  const d = await loadChallan(id);
  if (!d) notFound();
  // Keyed on the counts, so the form starts empty again after each one.
  return <ChallanDetail key={`${d.returns.length}-${d.moves.map((m) => m.updated_at).join()}`} {...d} />;
}
