// Vouchers WhatsApp refused, with a way to send them again.
//
// Reached from the red "WhatsApp is not working" line and from Settings →
// WhatsApp. Not in the sidebar: most weeks it is empty.

import { requireAuth } from "@/lib/auth";
import { getMissedVouchers, MISSED_VOUCHER_ROLES } from "@/lib/missed-vouchers";
import { getWaTrouble } from "@/lib/wa-health";
import { MissedVouchersClient } from "./missed-vouchers-client";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function MissedVouchersPage() {
  await requireAuth([...MISSED_VOUCHER_ROLES]);
  const [rows, trouble] = await Promise.all([getMissedVouchers(), getWaTrouble()]);
  return <MissedVouchersClient rows={rows} blocked={trouble !== null} now={Date.now()} />;
}
