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
import { parsePrefs, type NoteRow } from "@/lib/notes";
import { NotesClient } from "./notes-client";

export const dynamic = "force-dynamic";

export default async function NotesPage() {
  const { profile } = await requireAuth();
  if (!canUseNotes(profile)) redirect(getDefaultRouteForProfile(profile));

  const admin = createAdminSupabaseClient();
  // Both at once: the tree and the person's display settings are
  // independent, and waiting for one before asking for the other adds
  // a round trip to every single load of the page.
  const [treeRes, prefRes] = await Promise.all([
    admin
      .from("notes")
      .select("id, parent_id, title, icon, position, updated_at, due_at, due_has_time, due_repeat")
      .eq("owner_id", profile.id)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true }),
    admin.from("profiles").select("notes_prefs").eq("id", profile.id).maybeSingle(),
  ]);

  return (
    <NotesClient
      initialNotes={(treeRes.data ?? []) as NoteRow[]}
      initialPrefs={parsePrefs(prefRes.data?.notes_prefs)}
    />
  );
}
