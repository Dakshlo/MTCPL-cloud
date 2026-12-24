import "server-only";

import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { GATE_BUCKET, readItems, type GateCard, type GateRow } from "@/lib/gate";

export { GATE_BUCKET, readItems };
export type { GateCard, GateDirection, GateItem, GateRow } from "@/lib/gate";

/** Long enough to look through a day's challans without re-signing. */
const SIGNED_FOR = 60 * 60 * 4;

/** How many crossings the feed loads at a time. */
export const PAGE = 40;

const COLUMNS =
  "id, direction, moved_at, party, challan_no, vehicle_no, purpose, items, note, " +
  "closes_id, closed_at, closed_by_id, photo_paths, recorded_by, created_at, updated_at";

/** Dress a batch of rows: one signing call and one name lookup for all. */
async function dress(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  rows: GateRow[],
): Promise<GateCard[]> {
  if (!rows.length) return [];

  const paths = [...new Set(rows.flatMap((r) => r.photo_paths ?? []))];
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data } = await admin.storage.from(GATE_BUCKET).createSignedUrls(paths, SIGNED_FOR);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }

  const ids = [...new Set(rows.map((r) => r.recorded_by).filter(Boolean) as string[])];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data } = await admin.from("profiles").select("id, full_name").in("id", ids);
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) {
      if (p.full_name) names.set(p.id, p.full_name);
    }
  }

  // An 'in' may name the 'out' it brings back — show which one, by the
  // party and challan the gate man would recognise, not a uuid.
  const closesIds = [...new Set(rows.map((r) => r.closes_id).filter(Boolean) as string[])];
  const closesLabel = new Map<string, string>();
  if (closesIds.length) {
    const { data } = await admin
      .from("gate_movements")
      .select("id, party, challan_no, moved_at")
      .in("id", closesIds);
    for (const o of (data ?? []) as { id: string; party: string; challan_no: string | null; moved_at: string }[]) {
      const d = new Date(o.moved_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
      closesLabel.set(o.id, o.challan_no ? `${o.challan_no} · ${d}` : `${o.party} · ${d}`);
    }
  }

  return rows.map((r) => ({
    ...r,
    items: readItems(r.items),
    photos: (r.photo_paths ?? []).map((p) => ({ path: p, url: signed.get(p) ?? null })),
    by_name: r.recorded_by ? (names.get(r.recorded_by) ?? null) : null,
    closes_label: r.closes_id ? (closesLabel.get(r.closes_id) ?? null) : null,
  }));
}

/**
 * The feed, newest crossing first.
 *
 * `before` is the moved_at of the oldest card already on screen, so the
 * next page continues from there rather than counting an offset that
 * shifts every time somebody records a crossing.
 */
export async function loadFeed(before?: string): Promise<{ cards: GateCard[]; more: boolean }> {
  const admin = createAdminSupabaseClient();
  let q = admin
    .from("gate_movements")
    .select(COLUMNS)
    .order("moved_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(PAGE + 1);
  if (before) q = q.lt("moved_at", before);

  const { data, error } = await q;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as unknown as GateRow[];
  const more = rows.length > PAGE;
  return { cards: await dress(admin, rows.slice(0, PAGE)), more };
}

/**
 * Everything that went out and has not come back.
 *
 * One indexed query against the partial index, which is the reason
 * `closed_at` is denormalised onto the 'out' row at all.
 */
export async function loadPendingOut(): Promise<GateCard[]> {
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("gate_movements")
    .select(COLUMNS)
    .eq("direction", "out")
    .is("closed_at", null)
    .order("moved_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return dress(admin, (data ?? []) as unknown as GateRow[]);
}

/** Party names already used, so the composer can suggest instead of ask. */
export async function loadParties(): Promise<string[]> {
  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("gate_movements")
    .select("party")
    .order("moved_at", { ascending: false })
    .limit(400);
  const seen = new Map<string, string>();
  for (const r of (data ?? []) as { party: string }[]) {
    const k = r.party.trim().toLowerCase();
    if (k && !seen.has(k)) seen.set(k, r.party.trim());
  }
  return [...seen.values()].slice(0, 60);
}
