// Notepad reminder → WhatsApp (migs 242/243, Daksh Dec 2026).
//
// A page in the private notepad can carry a date. On the morning of
// that date its OWNER — and nobody else, the notebook is private —
// gets a WhatsApp naming the page and the first line he wrote on it.
//
// DORMANT until env MSG91_WA_NOTE_REMINDER_TEMPLATE is set, the same
// pattern as every other WA feature here. Template body vars:
//   {{1}} the page title
//   {{2}} when: "today" / "yesterday" / "4 Jul"
//   {{3}} the first line of the page, or "(nothing written yet)"
//   {{4}} the link to the notepad
//
// Swept by /api/notes-reminders/run once a morning.

import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { sendWhatsAppTemplate, normalizeIndianMobile } from "@/lib/wa-send";
import { appBaseUrl } from "@/lib/wa-diary-mention";
import { UNTITLED, firstLine, parseBlocks, whenLabel } from "@/lib/notes";

type Admin = ReturnType<typeof createAdminSupabaseClient>;

/**
 * How late a missed reminder may still be sent.
 *
 * If the sweep does not run for a while — a deploy, an outage — the
 * rows are still sitting there waiting. Sending them all at once days
 * later is worse than not sending them: a burst of WhatsApps about
 * dates that have passed teaches him to ignore the next one. Anything
 * older than this is marked done quietly and shows as overdue in the
 * app instead, which is where an old date belongs.
 */
const STALE_AFTER_DAYS = 2;

export type ReminderRun = {
  due: number;
  sent: number;
  skippedNoPhone: number;
  skippedStale: number;
  dormant: boolean;
  /** Split of `due`: whole pages vs reminder lines inside a page. */
  pages: number;
  lines: number;
};

/** One thing to ping about, whichever of the two shapes it came from. */
type Pending = {
  kind: "page" | "line";
  /** notes.id for a page; note_reminders.id for a line. */
  rowId: string;
  ownerId: string;
  title: string;
  /** The sentence to send: a page's first line, or the line itself. */
  body: string;
  at: string | null;
  hasTime: boolean;
};

export async function sweepNoteReminders(): Promise<ReminderRun> {
  const template = (process.env.MSG91_WA_NOTE_REMINDER_TEMPLATE ?? "").trim();
  const admin: Admin = createAdminSupabaseClient();

  const now = new Date();
  const nowIso = now.toISOString();

  // Two shapes, one morning. A whole page that is due, and the single
  // lines inside pages that are due — see migration 244 for why the
  // second lives in its own table rather than in the page's body.
  const [pageRes, lineRes] = await Promise.all([
    admin.from("notes")
      .select("id, owner_id, title, body, due_at, remind_at, due_has_time")
      .lte("remind_at", nowIso)
      .is("reminded_at", null)
      .not("remind_at", "is", null)
      .limit(500),
    admin.from("note_reminders")
      .select("id, owner_id, note_id, text, remind_at, has_time, notes(title)")
      .lte("remind_at", nowIso)
      .is("reminded_at", null)
      .limit(500),
  ]);

  const pages = ((pageRes.data ?? []) as Array<{
    id: string; owner_id: string; title: string | null;
    body: unknown; due_at: string | null; remind_at: string | null;
    due_has_time: boolean | null;
  }>).map<Pending>((r) => ({
    kind: "page",
    rowId: r.id,
    ownerId: r.owner_id,
    title: r.title?.trim() || UNTITLED,
    body: firstLine(parseBlocks(r.body)) || "(nothing written yet)",
    at: r.due_at ?? r.remind_at,
    hasTime: r.due_has_time === true,
  }));

  const lines = ((lineRes.data ?? []) as Array<{
    id: string; owner_id: string; note_id: string; text: string | null;
    remind_at: string; has_time: boolean | null;
    notes: { title: string | null } | { title: string | null }[] | null;
  }>).map<Pending>((r) => {
    const parent = Array.isArray(r.notes) ? r.notes[0] : r.notes;
    return {
      kind: "line",
      rowId: r.id,
      ownerId: r.owner_id,
      title: parent?.title?.trim() || UNTITLED,
      body: r.text?.trim() || "(this reminder has no words on it)",
      at: r.remind_at,
      hasTime: r.has_time === true,
    };
  });

  const due = [...pages, ...lines];

  const out: ReminderRun = {
    due: due.length, sent: 0, skippedNoPhone: 0, skippedStale: 0,
    dormant: !template, pages: pages.length, lines: lines.length,
  };
  if (due.length === 0) return out;

  // Stamp first, send second — see the note on `markDone` below.
  const staleBefore = new Date(now.getTime() - STALE_AFTER_DAYS * 86_400_000);

  const owners = [...new Set(due.map((r) => r.ownerId))];
  const { data: profRows } = await admin
    .from("profiles")
    .select("id, full_name, phone")
    .in("id", owners);
  const phones = new Map(
    ((profRows ?? []) as Array<{ id: string; phone: string | null }>)
      .map((p) => [p.id, p.phone]),
  );

  for (const r of due) {
    /**
     * Mark it done BEFORE the send, not after.
     *
     * The two failures are not equal. Stamping afterwards means a
     * crash between the send and the stamp leaves the row looking
     * un-sent, and the next sweep sends it again — and the one after
     * that. A reminder that repeats every morning is the fastest way
     * to make somebody turn reminders off. Stamping first risks
     * losing a single ping, which the page itself still shows as due.
     */
    await admin
      .from(r.kind === "page" ? "notes" : "note_reminders")
      .update({ reminded_at: nowIso })
      .eq("id", r.rowId);

    if (!template) continue;                       // dormant: stamped, not sent
    if (r.at && new Date(r.at) < staleBefore) { out.skippedStale++; continue; }

    const to = normalizeIndianMobile(phones.get(r.ownerId) ?? null);
    if (!to) { out.skippedNoPhone++; continue; }

    try {
      await sendWhatsAppTemplate({
        to: [to],
        templateName: template,
        components: {
          body_1: { type: "text", value: r.title.slice(0, 120) },
          body_2: { type: "text", value: (whenLabel(r.at, r.hasTime) || "today").toLowerCase() },
          body_3: { type: "text", value: r.body.replace(/\s+/g, " ").slice(0, 300) },
          // Leading space so WhatsApp makes the URL tappable when the
          // approved template glues it to the preceding word.
          body_4: { type: "text", value: ` ${appBaseUrl()}/notes` },
        },
      });
      out.sent++;
    } catch {
      /* one bad number must not stop the rest of the morning's pings */
    }
  }

  return out;
}
