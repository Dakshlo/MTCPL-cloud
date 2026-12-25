"use server";

// Writes for the gate register (mig 250, photo-only since mig 252).
//
// gate_movements carries RLS with no policies, so the checks in here
// ARE the access control — there is nothing behind them. Every action
// starts with requireAuth() and then canUseGate / canAuditGate.

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canAuditGate, canUseGate } from "@/lib/gate-access";
import { bookSlip, codesOutside, findChallan, readMovement, syncChallan } from "@/lib/gate-read";
import { matchCode, type OutsideCode, type SlipLine } from "@/lib/gate-codes";
import { findChallanNo, GATE_BUCKET, readItems, type GateCard, type GateItem } from "@/lib/gate";
import { loadFeed, loadCard } from "./_data";

type Ok<T> = { ok: true } & T;
type Err = { ok: false; error: string };

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const orNull = (v: string) => (v ? v : null);

/** How long a gate man may take back something he just sent.
 *  The same ten minutes the work diary gives (mig 201). */
const UNSEND_MS = 10 * 60 * 1000;

/** Exactly what prepareGateUploadAction hands out. Anything else in a
 *  photo list did not come from an upload we prepared. */
const PATH = /^\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}-[A-Za-z0-9._-]+$/;

function parseItems(raw: string): GateItem[] {
  try {
    return readItems(JSON.parse(raw || "[]"));
  } catch {
    return [];
  }
}

function parsePaths(raw: string): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((p) => typeof p === "string" && PATH.test(p)).slice(0, 12) : [];
  } catch {
    return [];
  }
}

function refreshGate() {
  revalidatePath("/gate");
  revalidatePath("/gate/challans", "layout");
}

/**
 * Prepare one direct upload: photographs go browser → storage and never
 * through this server.
 */
export async function prepareGateUploadAction(
  name: string,
): Promise<Ok<{ path: string; token: string }> | Err> {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) return { ok: false, error: "Not allowed." };

  const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const safe = String(name ?? "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 100) || "photo.jpg";
  const path = `${day}/${crypto.randomUUID()}-${safe}`;
  const { data, error } = await createAdminSupabaseClient()
    .storage.from(GATE_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: error?.message || "Could not prepare the upload." };
  return { ok: true, path, token: data.token };
}

/**
 * Record a crossing from photographs alone.
 *
 * It is saved, with its time, before anybody reads anything. If the QR
 * on the paper named one of our own challans the exit or entry lands on
 * that challan here and now; everything slower happens in after().
 */
export async function recordCrossingAction(formData: FormData): Promise<Ok<{ id: string }> | Err> {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();

  const direction = txt(formData, "direction");
  if (direction !== "out" && direction !== "in") return { ok: false, error: "Exit or entry?" };

  const photos = parsePaths(txt(formData, "photo_paths"));
  const goods = parsePaths(txt(formData, "goods_paths"));
  if (!photos.length && !goods.length) return { ok: false, error: "Take a photo first." };

  const ch = await findChallan(admin, findChallanNo(txt(formData, "qr")));

  const { data, error } = await admin
    .from("gate_movements")
    .insert({
      direction,
      moved_at: new Date().toISOString(),
      party: ch?.party ?? null,
      challan_no: ch?.challan_no ?? null,
      vehicle_no: ch?.vehicle_no ?? null,
      purpose: ch?.purpose ?? null,
      challan_id: ch?.id ?? null,
      // Going out, the challan IS the list. Coming in, nobody knows yet.
      items: ch && direction === "out" ? ch.items : [],
      photo_paths: photos,
      goods_paths: goods,
      read_status: "pending",
      recorded_by: profile.id,
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message || "Could not save it." };

  const id = (data as { id: string }).id;
  if (ch) await syncChallan(admin, ch.id);
  after(() => readMovement(id));

  refreshGate();
  return { ok: true, id };
}

/**
 * Take back a crossing. The gate man gets ten minutes on his own; the
 * office can remove one at any time.
 */
export async function deleteCrossingAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();

  const id = txt(formData, "id");
  if (!id) return { ok: false, error: "Which one?" };

  const { data } = await admin
    .from("gate_movements")
    .select("id, direction, recorded_by, created_at, closes_id, photo_paths, goods_paths, challan_id")
    .eq("id", id)
    .maybeSingle();
  const row = data as {
    id: string; direction: string; recorded_by: string | null; created_at: string; closes_id: string | null;
    photo_paths: string[]; goods_paths: string[]; challan_id: string | null;
  } | null;
  if (!row) return { ok: false, error: "It is already gone." };

  if (!canAuditGate(profile)) {
    if (row.recorded_by !== profile.id) return { ok: false, error: "That is not yours to remove." };
    if (Date.now() - new Date(row.created_at).getTime() > UNSEND_MS) {
      return { ok: false, error: "Past ten minutes — ask the office to correct it." };
    }
  }

  // Reopen whatever this one closed, before it stops existing.
  if (row.closes_id) {
    await admin
      .from("gate_movements")
      .update({ closed_at: null, closed_by_id: null })
      .eq("id", row.closes_id)
      .eq("closed_by_id", id);
  }

  // The stones this entry brought back go outside again.
  if (row.direction === "in") {
    const { error: e } = await admin.rpc("gate_set_slip", { p_movement: id, p_lines: [], p_by: profile.id });
    if (e) return { ok: false, error: e.message };
  }

  const { error } = await admin.from("gate_movements").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  if (row.challan_id) await syncChallan(admin, row.challan_id);

  const files = [...(row.photo_paths ?? []), ...(row.goods_paths ?? [])];
  if (files.length) await admin.storage.from(GATE_BUCKET).remove(files).catch(() => {});

  refreshGate();
  return { ok: true };
}

/**
 * Fill in or correct a crossing. Office only.
 *
 * Typing one of our own numbers (GC-…) links the entry to that challan,
 * which is the way back when a QR was torn or the photo was blurred.
 * Then the challan is the truth and the typed party and items are not.
 */
export async function editCrossingAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) return { ok: false, error: "Only the office can correct an entry." };
  const admin = createAdminSupabaseClient();

  const id = txt(formData, "id");
  const { data } = await admin
    .from("gate_movements").select("direction, challan_id, items").eq("id", id).maybeSingle();
  const row = data as { direction: string; challan_id: string | null; items: unknown } | null;
  if (!row) return { ok: false, error: "It is already gone." };

  const rawNo = txt(formData, "challan_no").slice(0, 60);
  const ours = findChallanNo(rawNo);
  const ch = await findChallan(admin, ours);
  if (ours && !ch) return { ok: false, error: `${ours} is not in our challan book.` };

  const patch: Record<string, unknown> = {
    note: orNull(txt(formData, "note").slice(0, 2000)),
    // Somebody has now looked at it, which is all a problem asks for.
    problems: [],
    read_status: "done",
    challan_id: ch?.id ?? null,
  };
  if (ch) {
    Object.assign(patch, {
      party: ch.party, challan_no: ch.challan_no, vehicle_no: ch.vehicle_no, purpose: ch.purpose,
    });
    if (row.direction === "out") patch.items = ch.items;
    // Items and ticks read against a different paper mean nothing here.
    else if (row.challan_id !== ch.id) Object.assign(patch, { items: [], ticks: null });
  } else {
    const party = txt(formData, "party").slice(0, 160);
    if (!party) return { ok: false, error: "Write the party name." };
    const items = parseItems(txt(formData, "items"));
    if (!items.length) return { ok: false, error: "Write at least one item." };
    Object.assign(patch, {
      party, items, ticks: null,
      challan_no: orNull(rawNo),
      vehicle_no: orNull(txt(formData, "vehicle_no").slice(0, 40).toUpperCase()),
      purpose: orNull(txt(formData, "purpose").slice(0, 60)),
    });
  }

  if (row.direction === "in") {
    // No codes in this correction, so none stay booked.
    patch.slip = null;
    const { error: e } = await admin.rpc("gate_set_slip", { p_movement: id, p_lines: [], p_by: profile.id });
    if (e) return { ok: false, error: e.message };
  }
  const { error } = await admin.from("gate_movements").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };
  for (const c of new Set([row.challan_id, ch?.id])) if (c) await syncChallan(admin, c);

  refreshGate();
  return { ok: true };
}

/** What could be on this slip: every stone outside, plus its own. */
export async function outsideForAction(id: string): Promise<Ok<{ outside: OutsideCode[] }> | Err> {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) return { ok: false, error: "Not allowed." };
  try {
    return { ok: true, outside: await codesOutside(createAdminSupabaseClient(), id) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not load the stones." };
  }
}

/** The office says which stones an entry brought back. */
export async function saveSlipAction(
  id: string, stones: { code: string; broken: boolean }[], note: string,
): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) return { ok: false, error: "Only the office can correct an entry." };
  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("gate_movements").select("direction, challan_id").eq("id", id).maybeSingle();
  const row = data as { direction: string; challan_id: string | null } | null;
  if (!row || row.direction !== "in") return { ok: false, error: "It is already gone." };

  try {
    const outside = await codesOutside(admin, id);
    const slip: SlipLine[] = [];
    for (const s of (Array.isArray(stones) ? stones : []).slice(0, 200)) {
      const { hit } = matchCode(String(s.code ?? ""), true, outside);
      if (!hit) return { ok: false, error: `${s.code} is not outside.` };
      if (!hit.left_at) return { ok: false, error: `${hit.code} is on ${hit.challan_no}, which has no exit yet.` };
      slip.push({
        read: hit.code, state: "back", broken: !!s.broken, code: hit.code,
        challan_id: hit.challan_id, line: hit.line, options: [],
      });
    }
    if (!slip.length) return { ok: false, error: "Choose at least one stone." };
    // A photo still being read must not land on top of this.
    await admin.from("gate_movements").update({ read_status: "done" }).eq("id", id);
    const got = await bookSlip(admin, id, slip, outside, profile.id);
    const { error } = await admin.from("gate_movements").update({
      slip, items: got.items, problems: [], note: orNull(String(note ?? "").trim().slice(0, 2000)),
      ...(row.challan_id ? {} : { party: got.party, challan_no: got.challan_no }),
    }).eq("id", id);
    if (error) return { ok: false, error: error.message };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not save it." };
  }
  refreshGate();
  return { ok: true };
}

/** The office has seen the warning and it needs nothing more. */
export async function clearProblemsAction(id: string): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) return { ok: false, error: "Not allowed." };
  const { error } = await createAdminSupabaseClient()
    .from("gate_movements").update({ problems: [] }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  refreshGate();
  return { ok: true };
}

/** Read the photos again — for a read that failed or never finished. */
export async function rereadAction(id: string): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) return { ok: false, error: "Not allowed." };
  const { error } = await createAdminSupabaseClient()
    .from("gate_movements").update({ read_status: "pending" }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  after(() => readMovement(id));
  refreshGate();
  return { ok: true };
}

/**
 * Mark an outward challan returned (or not). Only for OTHER people's
 * challans: ours are settled by counting, never by one press, because
 * "returned" is exactly the word that hides four missing pieces.
 */
export async function setReturnedAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) return { ok: false, error: "Only the office can mark this." };
  const admin = createAdminSupabaseClient();

  const id = txt(formData, "id");
  const returned = txt(formData, "returned") === "1";
  const { data } = await admin
    .from("gate_movements").select("direction, challan_id").eq("id", id).maybeSingle();
  const row = data as { direction: string; challan_id: string | null } | null;
  if (!row || row.direction !== "out") return { ok: false, error: "Only an exit can be returned." };
  if (row.challan_id) return { ok: false, error: "Count the items on the challan instead." };

  const { error } = await admin
    .from("gate_movements")
    .update({ closed_at: returned ? new Date().toISOString() : null, closed_by_id: null })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };

  refreshGate();
  return { ok: true };
}

/**
 * The next page of the feed, keyed on the crossing time of the oldest
 * card on screen rather than an offset, which would shift every time
 * somebody records a lorry.
 */
export async function loadCardAction(id: string): Promise<GateCard | null> {
  const { profile } = await requireAuth();
  return canUseGate(profile) ? loadCard(id) : null;
}

export async function loadMoreAction(
  before: string,
): Promise<Ok<{ cards: GateCard[]; more: boolean }> | Err> {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) return { ok: false, error: "Not allowed." };
  try {
    const { cards, more } = await loadFeed(before);
    return { ok: true, cards, more };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not load older entries." };
  }
}
