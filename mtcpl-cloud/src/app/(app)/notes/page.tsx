/**
 * Notepad (mig 242) — a private, nested notebook.
 *
 * Dev-only while it is being tried out; see lib/notes-access.
 *
 * The tree ships with the page, the bodies do not. A notebook is
 * navigated far more often than it is read, and sending every page's
 * blocks on every load would make the thing slower the longer somebody
 * uses it — the one property a notebook must never have. Opening a
 * page fetches that page.
 */

import { redirect } from "next/navigation";
import { requireAuth, getDefaultRouteForProfile } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canUseNotes } from "@/lib/notes-access";
import type { NoteRow } from "@/lib/notes";
import { NotesClient } from "./notes-client";

export const dynamic = "force-dynamic";

export default async function NotesPage() {
  const { profile } = await requireAuth();
  if (!canUseNotes(profile)) redirect(getDefaultRouteForProfile(profile));

  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("notes")
    .select("id, parent_id, title, icon, position, updated_at")
    .eq("owner_id", profile.id)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  return <NotesClient initialNotes={(data ?? []) as NoteRow[]} />;
}
