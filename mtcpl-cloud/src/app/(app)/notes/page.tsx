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
import { getAuthContext, requireAuth, getDefaultRouteForProfile } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canUseNotes } from "@/lib/notes-access";
import { TREE_COLUMNS, notepadShut, readNotepadLock } from "@/lib/notes-lock";
import { parsePrefs, type NoteRow } from "@/lib/notes";
import { noteFonts } from "./fonts";
import { NotesClient } from "./notes-client";
import { NotesGate } from "./notes-gate";

export const dynamic = "force-dynamic";

export default async function NotesPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string }>;
}) {
  /**
   * A reminder's WhatsApp links straight to the page it is about, so
   * this one screen has to survive arriving cold on a phone.
   *
   * requireAuth bounces to /login and forgets where you were going,
   * which is right for someone opening the app and wrong for someone
   * tapping a link about one particular page: he signs in and lands
   * on the dashboard, with the thing he was reminded of nowhere in
   * sight. So the signed-out case is handled here, with the
   * destination carried along. Nothing else in the app changes.
   */
  const params = await searchParams;
  const openId = typeof params.open === "string" ? params.open.slice(0, 40) : null;

  const ctx = await getAuthContext();
  if (!ctx.user || !ctx.profile) {
    const back = openId ? `/notes?open=${encodeURIComponent(openId)}` : "/notes";
    redirect(`/login?next=${encodeURIComponent(back)}`);
  }

  const { profile } = await requireAuth();
  if (!canUseNotes(profile)) redirect(getDefaultRouteForProfile(profile));

  const admin = createAdminSupabaseClient();

  /**
   * The door, before anything is read (mig 249).
   *
   * This is the whole of the feature's security and it is
   * deliberately HERE, ahead of the queries, not in a filter in the
   * browser. A shut notepad costs one small lookup and returns a
   * password box: no tree, no titles, no settings, nothing about how
   * many notebooks there are. A title is already content — a page
   * called "Money to give Ramesh" has said the thing — so the only
   * safe amount to ship before the password is none.
   */
  if (await notepadShut(admin, profile.id)) {
    return (
      <>
        <span className="allow-portrait" hidden />
        <NotesGate back={openId} />
      </>
    );
  }

  // Both at once: the tree and the person's display settings are
  // independent, and waiting for one before asking for the other adds
  // a round trip to every single load of the page.
  const [treeRes, prefRes, lockRow] = await Promise.all([
    admin
      .from("notes")
      .select(TREE_COLUMNS)
      .eq("owner_id", profile.id)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true }),
    admin.from("profiles").select("notes_prefs").eq("id", profile.id).maybeSingle(),
    // Only so the ⋯ menu can offer "change" rather than "set". The
    // digest itself stays here; what crosses to the browser is one
    // boolean.
    readNotepadLock(admin, profile.id),
  ]);

  const notes: NoteRow[] = (treeRes.data ?? []) as unknown as NoteRow[];

  return (
    <>
      {/* The notepad is the one screen that reads better upright: it
          is a column of text, and a reminder's link lands here with
          the phone however the person happens to be holding it. The
          app-wide "turn your phone" overlay would be the first thing
          he saw. See globals.css — .allow-portrait opts a page out. */}
      <span className="allow-portrait" hidden />
      <NotesClient
        initialNotes={notes}
        initialPrefs={parsePrefs(prefRes.data?.notes_prefs)}
        // Only honour it if it is really his — an id in a URL must
        // never be a way to ask whether somebody else's page exists.
        // Walking past the password is already impossible: a shut
        // notepad never reaches this line.
        initialOpenId={openId && notes.some((x) => x.id === openId) ? openId : null}
        hasLock={!!lockRow}
        fontVars={noteFonts}
      />
    </>
  );
}
