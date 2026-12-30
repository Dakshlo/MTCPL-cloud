/**
 * Payment vouchers that WhatsApp refused, so the vendor never got them there.
 *
 * Read from the audit log: a payment is missed when its last WhatsApp try
 * failed and none has gone through since. The email voucher is a separate
 * send, so a missed one may still have reached the vendor by email.
 */

import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const MISSED_VOUCHER_ROLES = ["owner", "developer"] as const;

/** How far back the list goes. Older than this is not worth sending. */
const DAYS = 31;

export type MissedVoucher = {
  paymentId: string;
  vendor: string;
  billNo: string;
  amount: number;
  /** When it was paid. */
  paidAt: string | null;
  emailed: boolean;
};

type Admin = ReturnType<typeof createAdminSupabaseClient>;

/** entity id → time of the latest row of this action. Paged: see the 1000-row cap. */
async function latest(admin: Admin, action: string, since: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("audit_logs")
      .select("entity_id, created_at")
      .eq("action", action)
      .gte("created_at", since)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) out.set(String(r.entity_id), String(r.created_at));
    if ((data?.length ?? 0) < 1000) return out;
  }
}

export async function getMissedVouchers(): Promise<MissedVoucher[]> {
  const admin = createAdminSupabaseClient();
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const [failed, sent, emailed] = await Promise.all([
    latest(admin, "vendor_payment_wa_failed", since),
    latest(admin, "vendor_payment_wa_sent", since),
    latest(admin, "vendor_payment_email_sent", since),
  ]);
  const ids = [...failed].filter(([id, at]) => (sent.get(id) ?? "") < at).map(([id]) => id);

  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
  const pages = await Promise.all(chunks.map((c) => admin
    .from("bill_payments")
    .select("id, status, paid_amount, paid_at, bank_rejected_at, bank_decline_status, bills(vendor_bill_no, bill_vendors(name))")
    .in("id", c)));

  const out: MissedVoucher[] = [];
  for (const { data, error } of pages) {
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as unknown as Array<{
      id: string; status: string; paid_amount: number | null; paid_at: string | null;
      bank_rejected_at: string | null; bank_decline_status: string | null;
      bills: { vendor_bill_no: string | null; bill_vendors: { name: string } | null } | null;
    }>) {
      // Money that came back must not be announced as paid.
      if (r.status !== "paid" || r.bank_rejected_at || r.bank_decline_status === "pending" || r.bank_decline_status === "approved") continue;
      out.push({
        paymentId: r.id,
        vendor: r.bills?.bill_vendors?.name ?? "Unknown vendor",
        billNo: r.bills?.vendor_bill_no ?? "",
        amount: Number(r.paid_amount) || 0,
        paidAt: r.paid_at,
        emailed: emailed.has(r.id),
      });
    }
  }
  return out.sort((a, b) => a.vendor.localeCompare(b.vendor) || (a.paidAt ?? "").localeCompare(b.paidAt ?? ""));
}
