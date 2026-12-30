"use server";

// The office's side of a gate challan (mig 252): write it, count it
// back, cancel it. RLS has no policies on these tables, so
// canAuditGate in every action IS the access control.

import { revalidatePath } from "next/cache";

import { requireAuth } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canAuditGate } from "@/lib/gate-access";
import { isOwnCode, isPieces, MAX_LINES, readItems, type GateCount } from "@/lib/gate";
import { codesOutside } from "@/lib/gate-read";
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

// ── Slab codes: READ only. Nothing in this module writes a slab. ──
const STONE_COLS = "id, label, length_ft, width_ft, thickness_ft, status";
type SlabRow = {
  id: string; label: string | null; status: string;
  length_ft: number | null; width_ft: number | null; thickness_ft: number | null;
};
type OwnRow = { code: string; name: string; remark: string | null };
/** Cut, and still ours. Only a stone that exists can go on a lorry. */
const HERE: Record<string, string> = {
  cut_done: "Cut", carving_assigned: "Carving", carving_in_progress: "Carving", completed: "Ready",
};
const AWAY: Record<string, string> = {
  open: "not cut yet", planned: "not cut yet", dispatched: "already dispatched",
  rejected: "rejected", cancelled: "cancelled",
};
const sizeOf = (s: SlabRow) => {
  const d = [s.length_ft, s.width_ft, s.thickness_ft].map(Number).filter((n) => n > 0);
  return d.length === 3 ? d.join("x") : null;
};

/** `why`: set when the stone cannot be put on a challan. */
export type Stone = { code: string; name: string; size: string | null; stage: string; why: string | null };

/** Find stones by code or by name. Numbers alone work: "0566-19". */
export async function searchStonesAction(q: string): Promise<Res<{ stones: Stone[]; more: boolean }>> {
  const me = await office();
  if (!me) return NOT_ALLOWED;
  const words = String(q ?? "").toUpperCase().replace(/[^A-Z0-9 -]/g, " ").split(/\s+/).filter(Boolean).slice(0, 4);
  if (words.join("").length < 2) return { ok: true, stones: [], more: false };
  const LIMIT = 60;
  const admin = createAdminSupabaseClient();
  const find = (here: boolean) => {
    let s = admin.from("slab_requirements").select(STONE_COLS);
    // Every word must be somewhere: "ROHTAK JALI", "0566 JALI".
    for (const w of words) s = s.or(`id.ilike.%${w}%,label.ilike.%${w}%`);
    const list = Object.keys(HERE);
    return (here ? s.in("status", list) : s.not("status", "in", `(${list.join(",")})`)).order("id").limit(LIMIT + 1);
  };
  // Pieces we numbered ourselves: the same one goes out again by the same code.
  let own = admin.from("gate_items").select("code, name, remark");
  for (const w of words) own = own.or(`code.ilike.%${w}%,name.ilike.%${w}%,remark.ilike.%${w}%`);
  const [a, b, mine, out] = await Promise.all([
    find(true), find(false), own.order("n", { ascending: false }).limit(LIMIT + 1), codesOutside(admin),
  ]);
  const failed = a.error ?? b.error ?? mine.error;
  if (failed) return { ok: false, error: failed.message };
  const on = new Map(out.map((o) => [o.code, o]));
  const here = (a.data ?? []) as unknown as SlabRow[];
  // Stones that cannot go are shown only when few match, to answer
  // "why can I not find it?" without burying the ones that can.
  const away = here.length < 10 ? ((b.data ?? []) as unknown as SlabRow[]).slice(0, 10) : [];
  const items = (mine.data ?? []) as unknown as OwnRow[];
  const nat = (x: SlabRow, y: SlabRow) => x.id.localeCompare(y.id, "en", { numeric: true });
  return {
    ok: true,
    more: here.length > LIMIT || items.length > LIMIT,
    stones: [...items.slice(0, LIMIT).map((s) => {
      const o = on.get(s.code);
      return { code: s.code, name: s.name, size: s.remark, stage: "Item", why: o ? `on ${o.challan_no}, ${o.party}` : null };
    }), ...[...here.slice(0, LIMIT).sort(nat), ...away.sort(nat)].map((s) => {
      const o = on.get(s.id);
      return {
        code: s.id, name: s.label?.trim() || "Slab", size: sizeOf(s), stage: HERE[s.status] ?? "",
        why: o ? `on ${o.challan_no}, ${o.party}` : HERE[s.status] ? null : (AWAY[s.status] ?? s.status),
      };
    })],
  };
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
  items: { code?: string; name: string; qty: number | null; unit: string | null; remark?: string | null }[];
};

export async function saveChallanAction(input: ChallanInput): Promise<Res<{ id: string }>> {
  const me = await office();
  if (!me) return NOT_ALLOWED;

  const t = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n) || null;
  const party = t(input.party, 160);
  if (!party) return { ok: false, error: "Write the vendor's name." };
  const items = readItems(input.items);
  if (!items.length) return { ok: false, error: "Add at least one item." };
  // Without a quantity there is nothing to subtract a return from.
  const bad = items.find((i) => i.qty === null || i.qty <= 0);
  if (bad) return { ok: false, error: `How many "${bad.name}"?` };

  const admin = createAdminSupabaseClient();
  // Ten identical pieces are ten lines, and the database gives each its
  // own code as the challan is saved (mig 254).
  const lines = items.reduce((n, i) => n + (isPieces(i) ? i.qty! : 1), 0);
  if (lines > MAX_LINES) {
    return { ok: false, error: `${lines} pieces need ${lines} codes. ${MAX_LINES} at most on one challan: split it, or send small things as "1 box".` };
  }
  const codes = items.map((i) => i.code).filter((c): c is string => !!c);
  const ownCodes = codes.filter(isOwnCode);
  if (ownCodes.length) {
    const { data, error } = await admin.from("gate_items").select("code, name, remark").in("code", ownCodes);
    if (error) return { ok: false, error: error.message };
    const found = new Map((data as unknown as OwnRow[]).map((s) => [s.code, s]));
    for (const it of items) {
      if (!isOwnCode(it.code)) continue;
      const s = found.get(it.code!);
      if (!s) return { ok: false, error: `${it.code} is not an item code in the system.` };
      Object.assign(it, { name: s.name, qty: 1, unit: "nos", remark: s.remark });
    }
  }
  if (codes.length > ownCodes.length) {
    // Name and size come from the slab itself, never from the browser.
    const { data, error } = await admin.from("slab_requirements").select(STONE_COLS).in("id", codes);
    if (error) return { ok: false, error: error.message };
    const found = new Map((data as unknown as SlabRow[]).map((s) => [s.id, s]));
    for (const it of items) {
      if (!it.code || isOwnCode(it.code)) continue;
      const s = found.get(it.code);
      if (!s) return { ok: false, error: `${it.code} is not a slab code in the system.` };
      if (!HERE[s.status]) return { ok: false, error: `${s.id} is ${AWAY[s.status] ?? s.status}.` };
      Object.assign(it, { name: s.label?.trim() || "Slab", qty: 1, unit: "nos", remark: sizeOf(s) });
    }
  }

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
    items: items.flatMap((i) => isPieces(i)
      ? Array.from({ length: i.qty! }, () => ({ ...i, qty: 1, unit: "nos", make: true }))
      : [{ ...i, qty: Math.round((i.qty as number) * 1000) / 1000 }]),
  };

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

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** "The goods went out on …", from the gate sheet. Null takes it back. */
export async function setLeftAction(id: string, on: string | null): Promise<Res> {
  const me = await office();
  if (!me) return NOT_ALLOWED;
  if (on !== null && !isDay(on)) return { ok: false, error: "Choose the date they went out." };
  const { error } = await createAdminSupabaseClient().rpc("gate_set_left", { p_challan: id, p_on: on });
  if (error) return { ok: false, error: error.message };
  await logAudit(me.id, on ? "gate_challan_left" : "gate_challan_left_undone", "gate_challan", id, { on });
  refresh();
  return { ok: true };
}

export type SheetDay = { on: string; lines: GateCount[] };

/** The dates stamped on a gate sheet, all of them or none. */
export async function enterSheetAction(
  id: string, movementId: string | null, days: SheetDay[], note: string,
): Promise<Res<{ settled: boolean }>> {
  const me = await office();
  if (!me) return NOT_ALLOWED;
  const clean: SheetDay[] = [];
  for (const d of Array.isArray(days) ? days : []) {
    const lines = (Array.isArray(d.lines) ? d.lines : []).map((l) => ({
      line: Math.trunc(Number(l.line)),
      back: Number(l.back) || 0,
      broken: Number(l.broken) || 0,
      missing: Number(l.missing) || 0,
    })).filter((l) => l.back || l.broken || l.missing);
    if (!lines.length) continue;
    if (!isDay(d.on)) return { ok: false, error: "Choose the date first." };
    clean.push({ on: d.on, lines });
  }

  const { data, error } = await createAdminSupabaseClient().rpc("gate_enter_sheet", {
    p_challan: id, p_movement: movementId, p_days: clean,
    p_note: String(note ?? "").trim().slice(0, 1000) || null, p_by: me.id,
  });
  if (error) return { ok: false, error: error.message };
  await logAudit(me.id, "gate_challan_counted", "gate_challan", id, { days: clean, settled: data === true });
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
