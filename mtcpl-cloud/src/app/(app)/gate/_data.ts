import "server-only";

import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  GATE_BUCKET, isOwnCode, readItems,
  type GateCard, type GateChallan, type GateReturn, type GateRow,
} from "@/lib/gate";

export { GATE_BUCKET, readItems };
export type { GateCard, GateDirection, GateItem, GateRow } from "@/lib/gate";

/** Long enough to look through a day's challans without re-signing. */
const SIGNED_FOR = 60 * 60 * 4;

/** How many crossings the feed loads at a time. */
export const PAGE = 40;

const COLUMNS =
  "id, direction, moved_at, party, challan_no, vehicle_no, purpose, items, note, " +
  "closes_id, closed_at, closed_by_id, photo_paths, recorded_by, created_at, updated_at, " +
  "challan_id, goods_paths, read_status, problems, ticks, slip";

/** Dress a batch of rows: one signing call and one name lookup for all. */
async function dress(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  rows: GateRow[],
): Promise<GateCard[]> {
  if (!rows.length) return [];

  const paths = [...new Set(rows.flatMap((r) => [...(r.photo_paths ?? []), ...(r.goods_paths ?? [])]))];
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
    for (const o of (data ?? []) as { id: string; party: string | null; challan_no: string | null; moved_at: string }[]) {
      const d = new Date(o.moved_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
      closesLabel.set(o.id, o.challan_no ? `${o.challan_no} · ${d}` : `${o.party ?? "Exit"} · ${d}`);
    }
  }

  return rows.map((r) => ({
    ...r,
    items: readItems(r.items),
    photos: (r.photo_paths ?? []).map((p) => ({ path: p, url: signed.get(p) ?? null })),
    goods: (r.goods_paths ?? []).map((p) => ({ path: p, url: signed.get(p) ?? null })),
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

/** Every entry with an open question, however far down the feed it is. */
export async function loadToCheck(): Promise<GateCard[]> {
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("gate_movements")
    .select(COLUMNS)
    .neq("problems", "{}")
    .order("moved_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return dress(admin, (data ?? []) as unknown as GateRow[]);
}

/** One entry afresh, for a screen that is holding an old copy. */
export async function loadCard(id: string): Promise<GateCard | null> {
  const admin = createAdminSupabaseClient();
  const { data } = await admin.from("gate_movements").select(COLUMNS).eq("id", id).maybeSingle();
  return data ? (await dress(admin, [data as unknown as GateRow]))[0] : null;
}

// ── Our own challans (mig 252) ────────────────────────────────────

const asChallan = (r: unknown) =>
  ({ ...(r as object), items: readItems((r as { items: unknown }).items) }) as GateChallan;

export type ChallanWithReturns = GateChallan & { returns: GateReturn[] };

/** Newest first. Every open challan, plus finished ones: the latest 200
 *  for the screen, or all those made in `range` for the Excel. */
export async function loadChallans(range?: { from: string; to: string }): Promise<ChallanWithReturns[]> {
  const admin = createAdminSupabaseClient();
  const base = () => admin
    .from("gate_challans").select("*, returns:gate_challan_returns(*)")
    .order("created_at", { ascending: false }).order("id");
  const finished = "settled_at.not.is.null,cancelled_at.not.is.null";

  // Paginated: PostgREST cuts an uncapped select at 1000 without a word.
  const every = async (make: () => ReturnType<typeof base>) => {
    const out: unknown[] = [];
    for (let at = 0; ; at += 1000) {
      const { data, error } = await make().range(at, at + 999);
      if (error) throw new Error(error.message);
      out.push(...(data ?? []));
      if ((data ?? []).length < 1000) return out;
    }
  };
  const latest = async () => {
    const { data, error } = await base().or(finished).limit(200);
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown[];
  };
  const [open, done] = await Promise.all([
    every(() => base().is("settled_at", null).is("cancelled_at", null)),
    range
      ? every(() => base().or(finished).gte("created_at", range.from).lte("created_at", range.to))
      : latest(),
  ]);
  return [...open, ...done]
    .map((r) => asChallan(r) as ChallanWithReturns)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

/** One challan with every crossing and every count against it. */
export async function loadChallan(id: string): Promise<
  { challan: GateChallan; returns: GateReturn[]; moves: GateCard[]; names: Record<string, string> } | null
> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const admin = createAdminSupabaseClient();
  const [c, r, m] = await Promise.all([
    admin.from("gate_challans").select("*").eq("id", id).maybeSingle(),
    admin.from("gate_challan_returns").select("*").eq("challan_id", id).order("created_at"),
    admin.from("gate_movements").select(COLUMNS).eq("challan_id", id).order("moved_at"),
  ]);
  if (!c.data) return null;
  const challan = asChallan(c.data);
  const returns = (r.data ?? []) as unknown as GateReturn[];
  // An entry slip belongs to no one challan, so it is found through what
  // it brought back.
  const moves = (m.data ?? []) as unknown as GateRow[];
  const have = new Set(moves.map((x) => x.id));
  const slips = [...new Set(returns.map((x) => x.movement_id).filter((x): x is string => !!x && !have.has(x)))];
  if (slips.length) {
    const { data } = await admin.from("gate_movements").select(COLUMNS).in("id", slips);
    moves.push(...((data ?? []) as unknown as GateRow[]));
  }
  const ids = [...new Set([challan.created_by, ...returns.map((x) => x.confirmed_by)].filter(Boolean) as string[])];
  const names: Record<string, string> = {};
  if (ids.length) {
    const { data } = await admin.from("profiles").select("id, full_name").in("id", ids);
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) names[p.id] = p.full_name ?? "";
  }
  return { challan, returns, moves: await dress(admin, moves), names };
}

export type PartyBook = { name: string; phone: string | null; address: string | null }[];

/** Parties and item names from earlier challans, so nothing is typed
 *  twice. This module's own history only — no other vendor list. */
export async function loadSuggestions(): Promise<{ parties: PartyBook; items: string[] }> {
  const { data } = await createAdminSupabaseClient()
    .from("gate_challans").select("party, party_phone, party_address, items")
    .order("created_at", { ascending: false }).limit(400);
  const parties = new Map<string, PartyBook[number]>();
  const items = new Map<string, string>();
  for (const r of (data ?? []) as { party: string; party_phone: string | null; party_address: string | null; items: unknown }[]) {
    const k = r.party.trim().toLowerCase();
    if (!parties.has(k)) parties.set(k, { name: r.party, phone: r.party_phone, address: r.party_address });
    for (const it of readItems(r.items)) {
      if (it.code && !isOwnCode(it.code)) continue;
      if (!items.has(it.name.toLowerCase())) items.set(it.name.toLowerCase(), it.name);
    }
  }
  return { parties: [...parties.values()], items: [...items.values()].slice(0, 200) };
}
