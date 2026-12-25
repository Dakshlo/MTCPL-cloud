// /gate/challans — the challans we print ourselves (mig 252). Office only.

import { redirect } from "next/navigation";

import { requireAuth } from "@/lib/auth";
import { canAuditGate } from "@/lib/gate-access";
import { challanState, tally } from "@/lib/gate";
import { gateAlertConfigured, getGateAlertNumbers } from "@/lib/wa-gate-alert";
import { loadChallans } from "../_data";
import { ChallanList, type ListRow } from "./list-client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Challans · MTCPL" };

export default async function ChallansPage() {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) redirect("/gate");

  const [challans, numbers] = await Promise.all([loadChallans(), getGateAlertNumbers()]);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  const rows: ListRow[] = challans.map((c) => {
    const t = tally(c.items, c.returns);
    const state = challanState(c);
    const left = c.items
      .map((it, i) => ({ it, out: t[i].out }))
      .filter((x) => x.out > 0)
      .map((x) => `${x.out} ${x.it.name}`);
    return {
      id: c.id,
      no: c.challan_no,
      party: c.party,
      state,
      made: c.created_at,
      left_at: c.left_at,
      expected: c.expected_back,
      late: !!c.expected_back && c.expected_back < today && (state === "out" || state === "check"),
      items: c.items.map((i) => `${i.qty} ${i.name}`).join(", "),
      outside: left.join(", "),
      lost: t.reduce((n, x) => n + x.broken + x.missing, 0),
    };
  });

  return <ChallanList rows={rows} numbers={numbers} waReady={gateAlertConfigured()} />;
}
