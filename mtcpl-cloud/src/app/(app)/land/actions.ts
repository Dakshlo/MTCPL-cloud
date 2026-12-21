"use server";

// Writes for the Land department (mig 247).
//
// Every one of these starts with requireAuth(LAND_ROLES). The tables
// carry RLS with no policies, so the role check in here IS the access
// control — there is no second line behind it.

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { LAND_ROLES, type Custody } from "@/lib/land-access";
import { checkLandPassword, closeLandLock, openLandLock } from "@/lib/land-lock";

const BUCKET = "land-docs";

type Ok<T> = { ok: true } & T;
type Err = { ok: false; error: string };

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const orNull = (v: string) => (v ? v : null);
/** Today in India, as a date string. The server runs in UTC, and a
 *  paper handed over at 9pm must not be filed under yesterday. */
function todayIst(): string {
  return new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Add a piece of land, or change one.
 *
 * Custody is NOT settable here, deliberately. A new row starts in hand
 * and only moveCustodyAction can shift it, so every move leaves a line
 * in the history. An edit form that could quietly flip "with bank" to
 * "in hand" would make that history a decoration.
 */
export async function saveLandAction(formData: FormData): Promise<Ok<{ id: string }> | Err> {
  const { profile } = await requireAuth(LAND_ROLES);
  const admin = createAdminSupabaseClient();

  const id = txt(formData, "id");
  const name = txt(formData, "name").slice(0, 200);
  if (!name) return { ok: false, error: "Give it a name — what you call it on site." };

  // Khasra, area, owner and the registry are NOT in here. The form
  // stopped asking for them — a name and an address is the whole of
  // the register now. They are left out of the patch rather than read
  // as blanks, so saving a rename cannot wipe what an older row still
  // holds in those columns.
  const patch = {
    name,
    village: orNull(txt(formData, "village").slice(0, 120)),
    tehsil: orNull(txt(formData, "tehsil").slice(0, 120)),
    district: orNull(txt(formData, "district").slice(0, 120)),
    state: orNull(txt(formData, "state").slice(0, 120)),
    notes: orNull(txt(formData, "notes").slice(0, 4000)),
    updated_by: profile.id,
    updated_at: new Date().toISOString(),
  };

  if (id) {
    const { error } = await admin.from("land_properties").update(patch).eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidatePath(`/land/${id}`);
    revalidatePath("/land");
    return { ok: true, id };
  }

  const { data, error } = await admin
    .from("land_properties")
    .insert({ ...patch, custody: "hand", custody_since: todayIst(), created_by: profile.id })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message || "Could not save it." };

  // The opening line of the history: it started in our hands.
  await admin.from("land_custody_log").insert({
    land_id: data.id,
    to_custody: "hand",
    moved_on: todayIst(),
    note: "Added to the register",
    moved_by: profile.id,
  });

  revalidatePath("/land");
  return { ok: true, id: data.id };
}

/**
 * Move the papers — to a bank, or back into our hands.
 *
 * The bank and what it is pledged for are kept on the row AND written
 * into the log. On the row so the card can say it at a glance; in the
 * log so that bringing them back does not erase where they had been.
 */
export async function moveCustodyAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth(LAND_ROLES);
  const admin = createAdminSupabaseClient();

  const landId = txt(formData, "land_id");
  const to = txt(formData, "to_custody") as Custody;
  if (!landId) return { ok: false, error: "Missing land." };
  if (to !== "hand" && to !== "bank") return { ok: false, error: "Where to?" };

  const bank = orNull(txt(formData, "bank_name").slice(0, 200));
  const pledged = orNull(txt(formData, "pledged_for").slice(0, 300));
  const on = txt(formData, "moved_on") || todayIst();
  const note = orNull(txt(formData, "note").slice(0, 500));

  // A bank is holding them: say which one. Without it the register
  // answers "not here" and nothing more, which is the question nobody
  // is asking.
  if (to === "bank" && !bank) return { ok: false, error: "Which bank is holding them?" };

  const { error } = await admin
    .from("land_properties")
    .update({
      custody: to,
      bank_name: to === "bank" ? bank : null,
      pledged_for: to === "bank" ? pledged : null,
      custody_since: on,
      updated_by: profile.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", landId);
  if (error) return { ok: false, error: error.message };

  const { error: logErr } = await admin.from("land_custody_log").insert({
    land_id: landId,
    to_custody: to,
    bank_name: bank,
    pledged_for: pledged,
    moved_on: on,
    note,
    moved_by: profile.id,
  });
  if (logErr) return { ok: false, error: logErr.message };

  revalidatePath(`/land/${landId}`);
  revalidatePath("/land");
  return { ok: true };
}

/** Prepare direct uploads: the files go browser → storage, never
 *  through this server. A registry scan is big. */
export async function prepareLandUploadAction(
  formData: FormData,
): Promise<Ok<{ uploads: Array<{ name: string; path: string; token: string }> }> | Err> {
  await requireAuth(LAND_ROLES);
  const admin = createAdminSupabaseClient();

  const landId = txt(formData, "land_id");
  if (!landId) return { ok: false, error: "Missing land." };

  let names: Array<{ name: string }> = [];
  try {
    const raw = JSON.parse(txt(formData, "names") || "[]");
    if (Array.isArray(raw)) names = raw.filter((n) => n && typeof n.name === "string");
  } catch { /* ignore */ }
  if (!names.length) return { ok: false, error: "No files to upload." };
  // A registry runs to 15 pages and a patta can run longer, so the cap
  // has to sit well clear of one document's worth — landing on exactly
  // fifteen would refuse the very thing this is for. There is no limit
  // on how many a plot ends up with; this only paces one upload.
  if (names.length > 40) return { ok: false, error: "Forty pages at a time — send the rest in a second go." };

  const uploads: Array<{ name: string; path: string; token: string }> = [];
  for (const n of names) {
    const safe = n.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120) || "file";
    const path = `${landId}/${crypto.randomUUID()}-${safe}`;
    const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) return { ok: false, error: error?.message || "Could not prepare the upload." };
    uploads.push({ name: n.name, path, token: data.token });
  }
  return { ok: true, uploads };
}

/** File the metadata once the bytes are already in storage. */
export async function saveLandDocsAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth(LAND_ROLES);
  const admin = createAdminSupabaseClient();

  const landId = txt(formData, "land_id");
  const docType = orNull(txt(formData, "doc_type").slice(0, 60));
  if (!landId) return { ok: false, error: "Missing land." };

  type Meta = { name: string; path: string; mime: string | null; size: number | null };
  let files: Meta[] = [];
  try {
    const raw = JSON.parse(txt(formData, "files") || "[]");
    if (Array.isArray(raw)) files = raw.filter((f) => f && typeof f.path === "string");
  } catch { /* ignore */ }
  if (!files.length) return { ok: false, error: "Nothing was uploaded." };

  const { error } = await admin.from("land_documents").insert(
    files.map((f) => ({
      land_id: landId,
      name: String(f.name ?? "file").slice(0, 200),
      path: f.path,
      mime: f.mime ?? null,
      size: f.size ?? null,
      doc_type: docType,
      uploaded_by: profile.id,
    })),
  );
  if (error) return { ok: false, error: error.message };

  revalidatePath(`/land/${landId}`);
  revalidatePath("/land");
  return { ok: true };
}

/** Take a paper off a piece of land, and out of storage with it. */
export async function deleteLandDocAction(formData: FormData): Promise<Ok<object> | Err> {
  await requireAuth(LAND_ROLES);
  const admin = createAdminSupabaseClient();

  const docId = txt(formData, "doc_id");
  if (!docId) return { ok: false, error: "Missing document." };

  const { data: row } = await admin
    .from("land_documents")
    .select("path, land_id")
    .eq("id", docId)
    .maybeSingle();
  if (!row) return { ok: false, error: "That document is already gone." };

  const { error } = await admin.from("land_documents").delete().eq("id", docId);
  if (error) return { ok: false, error: error.message };
  // The row is the record; a file left behind is clutter, not a bug.
  await admin.storage.from(BUCKET).remove([row.path]).catch(() => {});

  revalidatePath(`/land/${row.land_id}`);
  revalidatePath("/land");
  return { ok: true };
}

/**
 * Take a piece of land off the board.
 *
 * Archive, never delete. The papers and the custody history are the
 * whole point of the module, and a sold plot is a thing you still get
 * asked about. Nothing in the UI un-archives yet — ask and I will add
 * it rather than leaving a button nobody wanted.
 */
export async function archiveLandAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth(LAND_ROLES);
  const admin = createAdminSupabaseClient();

  const id = txt(formData, "id");
  if (!id) return { ok: false, error: "Missing land." };

  const { error } = await admin
    .from("land_properties")
    .update({ archived: true, updated_by: profile.id, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/land");
  return { ok: true };
}

/* ── The password on the scans ────────────────────────────────── */

/**
 * Open the papers.
 *
 * Nothing here returns a link: a right password sets the cookie and
 * the PAGE then re-renders with signed URLs it mints server-side.
 * That keeps one gate instead of two, and means a wrong guess leaves
 * the browser holding exactly what it held before — names, no files.
 *
 * The ~100ms scrypt costs a guesser the same as it costs him, which
 * is the whole of the rate limiting.
 */
export async function unlockLandDocsAction(formData: FormData): Promise<Ok<object> | Err> {
  const { profile } = await requireAuth(LAND_ROLES);
  const password = String(formData.get("password") ?? "");
  if (!password) return { ok: false, error: "Type the password." };

  if (!(await checkLandPassword(password))) {
    return { ok: false, error: "That is not the password." };
  }
  await openLandLock(profile.id);
  return { ok: true };
}

/** Shut it again, without waiting for the clock or the browser. */
export async function lockLandDocsAction(): Promise<Ok<object>> {
  await requireAuth(LAND_ROLES);
  await closeLandLock();
  return { ok: true };
}
