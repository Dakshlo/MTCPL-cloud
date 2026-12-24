"use server";

// Writes for the gate register (mig 250).
//
// gate_movements carries RLS with no policies, so the checks in here
// ARE the access control — there is nothing behind them. Every action
// starts with requireAuth() and then canUseGate / canAuditGate, because
// the gate is a per-person flag and not a role (see lib/gate-access).

import { revalidatePath } from "next/cache";

import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canAuditGate, canUseGate } from "@/lib/gate-access";
import { loadFeed } from "./_data";
import { GATE_BUCKET, readItems, type GateCard, type GateDirection, type GateItem } from "@/lib/gate";

type Ok<T> = { ok: true } & T;
type Err = { ok: false; error: string };

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const orNull = (v: string) => (v ? v : null);

/** How long a gate man may take back something he just wrote.
 *  The same ten minutes the work diary gives (mig 201). */
const UNSEND_MS = 10 * 60 * 1000;

/** Parse the items the composer sends, and keep only real lines. */
function parseItems(raw: string): GateItem[] {
  try {
    return readItems(JSON.parse(raw || "[]"));
  } catch {
    return [];
  }
}

/**
 * Prepare direct uploads: the photographs go browser → storage and
 * never through this server. A gate man is on a phone on factory wifi
 * and a challan photo is 3–4 MB.
 */
export async function prepareGateUploadAction(
  formData: FormData,
): Promise<Ok<{ uploads: Array<{ name: string; path: string; token: string }> }> | Err> {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();

  let names: Array<{ name: string }> = [];
  try {
    const raw = JSON.parse(txt(formData, "names") || "[]");
    if (Array.isArray(raw)) names = raw.filter((n) => n && typeof n.name === "string");
  } catch { /* ignore */ }
  if (!names.length) return { ok: false, error: "No photo to send." };
  if (names.length > 12) return { ok: false, error: "Twelve pages at a time." };

  const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const uploads: Array<{ name: string; path: string; token: string }> = [];
  for (const n of names) {
    const safe = n.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 100) || "challan";
    const path = `${day}/${crypto.randomUUID()}-${safe}`;
    const { data, error } = await admin.storage.from(GATE_BUCKET).createSignedUploadUrl(path);
    if (error || !data) return { ok: false, error: error?.message || "Could not prepare the upload." };
    uploads.push({ name: n.name, path, token: data.token });
  }
  return { ok: true, uploads };
}

/**
 * Record a crossing.
 *
 * `closes_id` is how an 'in' says which 'out' it brings back. It is
 * stamped onto the 'out' row as well, so "what is still outside the
 * gate" stays one indexed query — see the note in mig 250.
 */
export async function recordCrossingAction(formData: FormData): Promise<Ok<{ id: string }> | Err> {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();

  const direction = txt(formData, "direction") as GateDirection;
  if (direction !== "out" && direction !== "in") {
    return { ok: false, error: "Say whether it is going out or coming in." };
  }

  const party = txt(formData, "party").slice(0, 160);
  if (!party) return { ok: false, error: direction === "out" ? "Who is it going to?" : "Who is it coming from?" };

  const items = parseItems(txt(formData, "items"));
  if (!items.length) return { ok: false, error: "Write down at least one item." };

  // A crossing time the gate man can correct: he may be writing up
  // yesterday evening. Anything unparseable falls back to now rather
  // than refusing the entry.
  const movedRaw = txt(formData, "moved_at");
  let movedAt = new Date();
  if (movedRaw) {
    const d = new Date(movedRaw);
    if (!Number.isNaN(d.getTime())) movedAt = d;
  }
  // Never the future: a gate records what has happened.
  if (movedAt.getTime() > Date.now() + 60_000) movedAt = new Date();

  let photoPaths: string[] = [];
  try {
    const raw = JSON.parse(txt(formData, "photo_paths") || "[]");
    if (Array.isArray(raw)) photoPaths = raw.filter((p) => typeof p === "string").slice(0, 12);
  } catch { /* ignore */ }

  const closesId = orNull(txt(formData, "closes_id"));
  if (closesId && direction !== "in") {
    return { ok: false, error: "Only something coming in can close an outward challan." };
  }
  if (closesId) {
    const { data: out } = await admin
      .from("gate_movements")
      .select("id, direction, closed_at")
      .eq("id", closesId)
      .maybeSingle();
    const o = out as { id: string; direction: string; closed_at: string | null } | null;
    if (!o || o.direction !== "out") return { ok: false, error: "That outward challan no longer exists." };
    if (o.closed_at) return { ok: false, error: "That one has already been marked as returned." };
  }

  const { data, error } = await admin
    .from("gate_movements")
    .insert({
      direction,
      moved_at: movedAt.toISOString(),
      party,
      challan_no: orNull(txt(formData, "challan_no").slice(0, 60)),
      vehicle_no: orNull(txt(formData, "vehicle_no").slice(0, 40).toUpperCase()),
      purpose: orNull(txt(formData, "purpose").slice(0, 60)),
      items,
      note: orNull(txt(formData, "note").slice(0, 2000)),
      closes_id: closesId,
      photo_paths: photoPaths,
      recorded_by: profile.id,
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message || "Could not save it." };

  const id = (data as { id: string }).id;

  if (closesId) {
    // Stamp the 'out' as returned. If this fails the crossing is still
    // recorded — a missing stamp leaves it showing as pending, which is
    // the safe direction to be wrong in.
    await admin
      .from("gate_movements")
      .update({ closed_at: movedAt.toISOString(), closed_by_id: id })
      .eq("id", closesId)
      .is("closed_at", null);
  }

  revalidatePath("/gate");
  return { ok: true, id };
}

/**
 * Take back a crossing.
 *
 * The gate man gets ten minutes on his own entries — long enough to fix
 * a wrong direction or a photograph of the wrong paper. The office can
 * remove one at any time, because somebody has to be able to.
 */
export async function deleteCrossingAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();

  const id = txt(formData, "id");
  if (!id) return { ok: false, error: "Which one?" };

  const { data } = await admin
    .from("gate_movements")
    .select("id, recorded_by, created_at, closes_id, photo_paths")
    .eq("id", id)
    .maybeSingle();
  const row = data as
    | { id: string; recorded_by: string | null; created_at: string; closes_id: string | null; photo_paths: string[] }
    | null;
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

  const { error } = await admin.from("gate_movements").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };

  if (row.photo_paths?.length) {
    await admin.storage.from(GATE_BUCKET).remove(row.photo_paths).catch(() => {});
  }

  revalidatePath("/gate");
  return { ok: true };
}

/**
 * Correct a crossing already on the register. Office only — the gate
 * man's ten minutes above is the version he gets.
 */
export async function editCrossingAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) return { ok: false, error: "Only the office can correct a past entry." };
  const admin = createAdminSupabaseClient();

  const id = txt(formData, "id");
  if (!id) return { ok: false, error: "Which one?" };

  const party = txt(formData, "party").slice(0, 160);
  if (!party) return { ok: false, error: "A crossing needs a party." };

  const items = parseItems(txt(formData, "items"));
  if (!items.length) return { ok: false, error: "At least one item." };

  const movedRaw = txt(formData, "moved_at");
  const patch: Record<string, unknown> = {
    party,
    items,
    challan_no: orNull(txt(formData, "challan_no").slice(0, 60)),
    vehicle_no: orNull(txt(formData, "vehicle_no").slice(0, 40).toUpperCase()),
    purpose: orNull(txt(formData, "purpose").slice(0, 60)),
    note: orNull(txt(formData, "note").slice(0, 2000)),
  };
  if (movedRaw) {
    const d = new Date(movedRaw);
    if (!Number.isNaN(d.getTime()) && d.getTime() <= Date.now() + 60_000) {
      patch.moved_at = d.toISOString();
    }
  }

  const { error } = await admin.from("gate_movements").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/gate");
  return { ok: true };
}

/**
 * Mark an outward challan returned (or un-return it) without a fresh
 * inward entry — for the lorry that came back while nobody wrote it up.
 */
export async function setReturnedAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();

  const id = txt(formData, "id");
  const returned = txt(formData, "returned") === "1";
  if (!id) return { ok: false, error: "Which one?" };

  // Un-returning is a correction, not a gate action.
  if (!returned && !canAuditGate(profile)) {
    return { ok: false, error: "Only the office can reopen a closed challan." };
  }

  const { data } = await admin
    .from("gate_movements")
    .select("id, direction, closed_by_id")
    .eq("id", id)
    .maybeSingle();
  const row = data as { id: string; direction: string; closed_by_id: string | null } | null;
  if (!row || row.direction !== "out") return { ok: false, error: "Only an outward challan can be returned." };
  if (!returned && row.closed_by_id) {
    return { ok: false, error: "An inward entry closed this one — remove that entry instead." };
  }

  const { error } = await admin
    .from("gate_movements")
    .update({ closed_at: returned ? new Date().toISOString() : null, closed_by_id: null })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/gate");
  return { ok: true };
}

/**
 * The next page of the feed.
 *
 * Keyed on the crossing time of the oldest card already on screen, not
 * an offset — an offset shifts under you every time somebody at the
 * gate records a lorry while you are reading.
 */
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
