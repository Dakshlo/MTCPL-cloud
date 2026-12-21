// Reads for the Land department (mig 247).
//
// Service-role throughout: the tables have RLS on with no policies, so
// nothing reaches them except through code that has already checked
// the role. Every caller of these functions sits behind requireAuth
// with LAND_ROLES.

import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { Custody } from "@/lib/land-access";
import type { Land, LandDoc, CustodyMove } from "./_types";

const BUCKET = "land-docs";
/** Long enough to read a registry, short enough that a copied link
 *  stops working the same morning. */
const SIGNED_FOR = 60 * 60;

type Row = Omit<Land, "doc_count">;

/** Every live piece of land, newest first, with its paper count. */
export async function loadLand(): Promise<Land[]> {
  const admin = createAdminSupabaseClient();

  const [landRes, docRes] = await Promise.all([
    admin
      .from("land_properties")
      .select(
        "id, name, khasra_no, village, tehsil, district, state, area_value, area_unit," +
          " owner_name, registry_no, registry_date, custody, bank_name, pledged_for," +
          " custody_since, notes, archived, created_at, updated_at",
      )
      .eq("archived", false)
      .order("created_at", { ascending: false }),
    // One query for all the counts rather than one per card. The
    // register is tens of rows, not thousands, so pulling the ids and
    // tallying here is cheaper than a view.
    admin.from("land_documents").select("land_id"),
  ]);

  const counts = new Map<string, number>();
  for (const d of (docRes.data ?? []) as Array<{ land_id: string }>) {
    counts.set(d.land_id, (counts.get(d.land_id) ?? 0) + 1);
  }

  return ((landRes.data ?? []) as unknown as Row[]).map((r) => ({
    ...r,
    custody: (r.custody === "bank" ? "bank" : "hand") as Custody,
    doc_count: counts.get(r.id) ?? 0,
  }));
}

/**
 * One piece of land with its papers and its custody history.
 *
 * `signUrls` is the lock. False and the papers do not come back at
 * all — no signed link, and no row either. Only the count survives,
 * which is what the locked panel knocks on.
 *
 * The names are withheld along with the files on purpose. A scan
 * called "mortgage deed HDFC.pdf" has already said the thing before
 * anybody opens it, and a lock that leaves the titles in the page
 * source is a lock on the pictures only. See lib/land-lock: the gate
 * has to sit here, on the server, or it is just hiding what already
 * left.
 */
export async function loadOneLand(id: string, signUrls = true): Promise<{
  land: Land;
  docs: LandDoc[];
  moves: CustodyMove[];
} | null> {
  const admin = createAdminSupabaseClient();

  const { data: row } = await admin
    .from("land_properties")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!row) return null;

  const [docRes, moveRes] = await Promise.all([
    admin
      .from("land_documents")
      .select("id, name, path, mime, size, doc_type, created_at, profiles:uploaded_by(full_name)")
      .eq("land_id", id)
      .order("created_at", { ascending: false }),
    admin
      .from("land_custody_log")
      .select("id, to_custody, bank_name, pledged_for, moved_on, note, profiles:moved_by(full_name)")
      .eq("land_id", id)
      .order("moved_on", { ascending: false })
      .order("created_at", { ascending: false }),
  ]);

  type DocRow = Omit<LandDoc, "uploaded_by_name" | "url"> & {
    profiles: { full_name: string | null } | { full_name: string | null }[] | null;
  };
  const rawDocs = (docRes.data ?? []) as DocRow[];

  // Signed links, all in one call — the bucket is private, and a land
  // registry is not something to leave on a public URL.
  const signed = new Map<string, string>();
  if (rawDocs.length && signUrls) {
    const { data } = await admin.storage
      .from(BUCKET)
      .createSignedUrls(rawDocs.map((d) => d.path), SIGNED_FOR);
    for (const s of data ?? []) {
      if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
    }
  }

  const one = (p: DocRow["profiles"]) => (Array.isArray(p) ? p[0] : p)?.full_name ?? null;

  const docs: LandDoc[] = !signUrls ? [] : rawDocs.map((d) => ({
    id: d.id,
    name: d.name,
    path: d.path,
    mime: d.mime,
    size: d.size,
    doc_type: d.doc_type,
    created_at: d.created_at,
    uploaded_by_name: one(d.profiles),
    url: signed.get(d.path) ?? null,
  }));

  type MoveRow = Omit<CustodyMove, "moved_by_name"> & {
    profiles: { full_name: string | null } | { full_name: string | null }[] | null;
  };
  const moves: CustodyMove[] = ((moveRes.data ?? []) as MoveRow[]).map((m) => ({
    id: m.id,
    to_custody: m.to_custody,
    bank_name: m.bank_name,
    pledged_for: m.pledged_for,
    moved_on: m.moved_on,
    note: m.note,
    moved_by_name: one(m.profiles),
  }));

  const land: Land = {
    ...(row as Row),
    custody: ((row as Row).custody === "bank" ? "bank" : "hand") as Custody,
    // From the raw rows, not from `docs` — locked, that list is empty
    // and the panel still has to say how many are behind the door.
    doc_count: rawDocs.length,
  };

  return { land, docs, moves };
}
