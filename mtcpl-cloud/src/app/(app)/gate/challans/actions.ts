"use server";

// The office's side of a gate challan (mig 252): write it, count it
// back, cancel it. RLS has no policies on these tables, so
// canAuditGate in every action IS the access control.

import { revalidatePath } from "next/cache";

import { requireAuth } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canAuditGate } from "@/lib/gate-access";
import { readItems, type GateCount } from "@/lib/gate";
import { saveGateAlertNumbers } from "@/lib/wa-gate-alert";

type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const NOT_ALLOWED = { ok: false as const, error: "Not allowed." };

async function office() {
  const { profile } = await requireAuth();
  return canAuditGate(profile) ? profile : null;
}

function refresh() {
  revalidatePath("/gate");
  revalidatePath("/gate/challans", "layout");
}

export type ChallanInput = {
  id?: string;
  party: string;
  party_phone: string;
  party_address: string;
  vehicle_no: string;
  purpose: string;
  returnable: boolean;
  expected_back: string;
  note: string;
  items: { name: string; qty: number | null; unit: string | null; remark?: string | null }[];
};

export async function saveChallanAction(input: ChallanInput): Promise<Res<{ id: string }>> {
  const me = await office();
  if (!me) return NOT_ALLOWED;

  const t = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n) || null;
  const party = t(input.party, 160);
  if (!party) return { ok: false, error: "Write the vendor's name." };
  const items = readItems(input.items);
  if (!items.length) return { ok: false, error: "Add at least one item." };
  if (items.length > 60) return { ok: false, error: "Sixty items at most on one challan." };
  // Without a quantity there is nothing to subtract a return from.
  const bad = items.find((i) => i.qty === null || i.qty <= 0);
  if (bad) return { ok: false, error: `How many "${bad.name}"?` };

  const row = {
    party,
    party_phone: t(input.party_phone, 30),
    party_address: t(input.party_address, 300),
    vehicle_no: t(input.vehicle_no, 40)?.toUpperCase() ?? null,
    purpose: t(input.purpose, 60) ?? "Jobwork",
    returnable: input.returnable !== false,
    expected_back:
      input.returnable !== false && /^\d{4}-\d{2}-\d{2}$/.test(input.expected_back) ? input.expected_back : null,
    note: t(input.note, 1000),
    items: items.map((i) => ({ ...i, qty: Math.round((i.qty as number) * 1000) / 1000 })),
  };
  const admin = createAdminSupabaseClient();

  if (input.id) {
    // Conditional on not having left: once the goods are outside, the
    // paper in the lorry and this row must say the same thing.
    const { data, error } = await admin
      .from("gate_challans").update(row)
      .eq("id", input.id).is("left_at", null).is("cancelled_at", null).select("id");
    if (error) return { ok: false, error: error.message };
    if (!data?.length) return { ok: false, error: "The goods have already left, so this challan cannot be changed." };
    refresh();
    return { ok: true, id: input.id };
  }

  const { data, error } = await admin
    .from("gate_challans").insert({ ...row, created_by: me.id }).select("id, challan_no").single();
  if (error || !data) return { ok: false, error: error?.message ?? "Could not save it." };
  const c = data as { id: string; challan_no: string };
  await logAudit(me.id, "gate_challan_created", "gate_challan", c.id, { no: c.challan_no, items: items.length });
  refresh();
  return { ok: true, id: c.id };
}

export async function cancelChallanAction(id: string): Promise<Res> {
  const me = await office();
  if (!me) return NOT_ALLOWED;
  const { data, error } = await createAdminSupabaseClient()
    .from("gate_challans").update({ cancelled_at: new Date().toISOString() })
    .eq("id", id).is("left_at", null).is("cancelled_at", null).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "The goods have already left. Count them back instead." };
  await logAudit(me.id, "gate_challan_cancelled", "gate_challan", id);
  refresh();
  return { ok: true };
}

export async function confirmReturnAction(
  id: string, movementId: string | null, lines: GateCount[], note: string,
): Promise<Res<{ settled: boolean }>> {
  const me = await office();
  if (!me) return NOT_ALLOWED;
  const clean = (Array.isArray(lines) ? lines : []).map((l) => ({
    line: Math.trunc(Number(l.line)),
    back: Number(l.back) || 0,
    broken: Number(l.broken) || 0,
    missing: Number(l.missing) || 0,
  })).filter((l) => l.back || l.broken || l.missing);

  const { data, error } = await createAdminSupabaseClient().rpc("gate_confirm_return", {
    p_challan: id, p_movement: movementId, p_lines: clean,
    p_note: String(note ?? "").trim().slice(0, 1000) || null, p_by: me.id,
  });
  if (error) return { ok: false, error: error.message };
  await logAudit(me.id, "gate_challan_counted", "gate_challan", id, { lines: clean, settled: data === true });
  refresh();
  return { ok: true, settled: data === true };
}

export async function undoReturnAction(id: string): Promise<Res> {
  const me = await office();
  if (!me) return NOT_ALLOWED;
  const { error } = await createAdminSupabaseClient().rpc("gate_undo_return", { p_challan: id });
  if (error) return { ok: false, error: error.message };
  await logAudit(me.id, "gate_challan_count_undone", "gate_challan", id);
  refresh();
  return { ok: true };
}

export async function saveAlertNumbersAction(raw: string): Promise<Res<{ numbers: string[] }>> {
  const me = await office();
  if (!me) return NOT_ALLOWED;
  const res = await saveGateAlertNumbers(String(raw ?? ""), me.id);
  if (res.ok) await logAudit(me.id, "gate_alert_numbers_updated", "app_settings", "wa_gate_alert", { count: res.numbers.length });
  return res;
}
