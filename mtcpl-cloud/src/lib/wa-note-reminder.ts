// Notepad reminder → WhatsApp (migs 242/243, Daksh Dec 2026).
//
// A page in the private notepad can carry a date. On the morning of
// that date its OWNER — and nobody else, the notebook is private —
// gets a WhatsApp naming the page and the first line he wrote on it.
//
// DORMANT until env MSG91_WA_NOTE_REMINDER_TEMPLATE is set, the same
// pattern as every other WA feature here. Template body vars:
//   {{1}} the page title
//   {{2}} when: "today" / "4 jul 3:30 pm" / "today (every month)"
//   {{3}} the reminder's own words, or the page's first line
//
// THREE body variables. Meta rejects a body whose variables are dense
// for its length, and rejects one that ends on a variable — the first
// draft did both, with the link as {{4}} on the last line.
//
// The link is a BUTTON instead, whose own variable is the page id:
//
//   https://mtcpl.org/notes?open={{1}}
//
// A button's variable is counted separately from the body's, so it
// costs nothing against that rule, and it lands him ON the page he
// was reminded about rather than at the front of the notebook. The
// page handles arriving there cold: see notes/page.tsx.
//
// Swept by /api/notes-reminders/run once a morning.

import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { sendWhatsAppTemplate, normalizeIndianMobile } from "@/lib/wa-send";
import {
  REPEAT_LABELS, UNTITLED, firstLine, nextOccurrence, parseBlocks,
  parseRepeat, whenLabel,
  type Repeat,
} from "@/lib/notes";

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
  /** How many were rolled on to their next turn rather than retired. */
  repeated: number;
  /** Sends MSG91 refused. These are put back and tried again. */
  failed: number;
  /** Why they were refused, for the trail. At most a handful. */
  errors: string[];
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
  repeat: Repeat;
  /** The page to open — for a line, the page it sits on. */
  noteId: string;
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
      .select("id, owner_id, title, body, due_at, remind_at, due_has_time, due_repeat")
      .lte("remind_at", nowIso)
      .is("reminded_at", null)
      .not("remind_at", "is", null)
      .limit(500),
    admin.from("note_reminders")
      .select("id, owner_id, note_id, text, remind_at, has_time, repeat, notes(title)")
      .lte("remind_at", nowIso)
      .is("reminded_at", null)
      .limit(500),
  ]);

  const pages = ((pageRes.data ?? []) as Array<{
    id: string; owner_id: string; title: string | null;
    body: unknown; due_at: string | null; remind_at: string | null;
    due_has_time: boolean | null; due_repeat: string | null;
  }>).map<Pending>((r) => ({
    kind: "page",
    rowId: r.id,
    noteId: r.id,
    ownerId: r.owner_id,
    title: r.title?.trim() || UNTITLED,
    body: firstLine(parseBlocks(r.body)) || "(nothing written yet)",
    // The firing being announced is remind_at; due_at is only the day
    // he first set, which on a repeat is months behind by now.
    at: r.remind_at ?? r.due_at,
    hasTime: r.due_has_time === true,
    repeat: parseRepeat(r.due_repeat),
  }));

  const lines = ((lineRes.data ?? []) as Array<{
    id: string; owner_id: string; note_id: string; text: string | null;
    remind_at: string; has_time: boolean | null; repeat: string | null;
    notes: { title: string | null } | { title: string | null }[] | null;
  }>).map<Pending>((r) => {
    const parent = Array.isArray(r.notes) ? r.notes[0] : r.notes;
    return {
      kind: "line",
      rowId: r.id,
      noteId: r.note_id,
      ownerId: r.owner_id,
      title: parent?.title?.trim() || UNTITLED,
      body: r.text?.trim() || "(this reminder has no words on it)",
      at: r.remind_at,
      hasTime: r.has_time === true,
      repeat: parseRepeat(r.repeat),
    };
  });

  const due = [...pages, ...lines];

  const out: ReminderRun = {
    due: due.length, sent: 0, skippedNoPhone: 0, skippedStale: 0,
    dormant: !template, pages: pages.length, lines: lines.length, repeated: 0,
    failed: 0, errors: [],
  };
  if (due.length === 0) { await recordRun(admin, out); return out; }

  /**
   * No template means NOTHING HAPPENS — not even a stamp.
   *
   * This went the other way first, and the live data caught it: the
   * cron was already running, found a real reminder somebody had set
   * for ten past ten, marked it done and sent nothing, because the
   * template had not been approved yet. He got silence and the
   * reminder was spent.
   *
   * A dormant feature must leave the world as it found it. Once the
   * template exists, anything still inside the stale window goes out
   * on the next sweep; anything older is quietly retired then, which
   * is what that window is for.
   */
  if (!template) { await recordRun(admin, out); return out; }

  /**
   * A reminder off a LOCKED page sends the name and not the words.
   *
   * WhatsApp prints the first part of a message on a phone's lock
   * screen, which is the same glance-over-the-shoulder the password
   * exists to stop — a lock that reads itself out loud on a phone is
   * not a lock. He still gets the ping and still knows which notebook
   * it is about; the sentence itself waits behind the password.
   *
   * The lock is judged with an EMPTY open set, deliberately: a cron
   * has no browser session, so every locked page counts as shut here
   * however many doors he happens to have open on his laptop.
   */
  await withholdLocked(admin, due);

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
    const again = r.at ? nextOccurrence(r.at, r.repeat, now) : null;
    if (again) {
      // It comes back: move it on rather than retiring it, and leave
      // reminded_at empty so the next turn is live.
      await admin
        .from(r.kind === "page" ? "notes" : "note_reminders")
        .update({ remind_at: again, reminded_at: null })
        .eq("id", r.rowId);
      out.repeated++;
    } else {
      await admin
        .from(r.kind === "page" ? "notes" : "note_reminders")
        .update({ reminded_at: nowIso })
        .eq("id", r.rowId);
    }

    if (r.at && new Date(r.at) < staleBefore) { out.skippedStale++; continue; }

    const to = normalizeIndianMobile(phones.get(r.ownerId) ?? null);
    if (!to) { out.skippedNoPhone++; continue; }

    try {
      await sendWhatsAppTemplate({
        to: [to],
        templateName: template,
        components: {
          body_1: { type: "text", value: r.title.slice(0, 120) },
          body_2: {
            type: "text",
            // What he asked for, in his words: "today", "4 jul",
            // "today (every month)".
            value: (
              (whenLabel(r.at, r.hasTime) || "today") +
              (r.repeat === "none" ? "" : ` (${REPEAT_LABELS[r.repeat].toLowerCase()})`)
            ).toLowerCase(),
          },
          body_3: { type: "text", value: r.body.replace(/\s+/g, " ").slice(0, 300) },
          // The button's URL suffix: ...?open=<this>. A reminder line
          // points at the page holding it, not at the line.
          //
          // subtype + index are what MSG91 wants for a dynamic URL
          // button; without them the value is sent as a body variable
          // and the template rejects the call. Same shape the OTP
          // template uses — see lib/msg91.
          button_1: { type: "text", value: r.noteId, subtype: "url", index: "0" },
        },
      });
      out.sent++;
    } catch (e) {
      /**
       * A refused send is PUT BACK, and the reason is written down.
       *
       * This used to be an empty catch. It cost a real morning: a
       * reminder was set, the stamp went on, MSG91 refused the call,
       * and the row then looked done for ever. He got silence, and
       * there was nothing anywhere to say why — not a wrong template
       * name, not a bad number, nothing.
       *
       * sendWhatsAppTemplate throws only when MSG91 answers with an
       * error, so nothing reached his phone and putting the row back
       * cannot double-send. The quarter-hourly sweep then tries again
       * until it works or the stale window retires it. The one case
       * still stamped-but-unsent is the process dying mid-send, which
       * is what stamping first is there to protect against.
       */
      out.failed++;
      if (out.errors.length < 5) {
        out.errors.push(`${r.title}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
      }
      await admin
        .from(r.kind === "page" ? "notes" : "note_reminders")
        .update({ remind_at: r.at, reminded_at: null })
        .eq("id", r.rowId);
      if (again) out.repeated--;
      console.error("[notes-reminders] send failed", e);
    }
  }

  await recordRun(admin, out);
  return out;
}

/**
 * Leave a note of what the last sweep did, in app_settings.
 *
 * A cron that runs every quarter of an hour and reports to nobody is
 * a cron you cannot debug. The counts and the first few refusals go
 * into one row so the question "did it even run?" has an answer that
 * does not need the hosting dashboard. It holds no notebook text —
 * only titles inside an error string, and only for the owner's eyes.
 */
async function recordRun(admin: Admin, out: ReminderRun): Promise<void> {
  try {
    await admin.from("app_settings").upsert({
      key: "notes_reminder_last_run",
      value: { ...out, at: new Date().toISOString() },
      updated_at: new Date().toISOString(),
    });
  } catch {
    /* the trail is a convenience; it must never break the sweep */
  }
}

/**
 * Blank the body of anything belonging to a locked notepad (mig 249).
 *
 * A reminder on a locked page would print the line he wrote onto his
 * phone's lock screen — the same glance over the shoulder the
 * password exists to stop. So the ping still goes, with the page's
 * name and the time, and the words stay behind the door.
 *
 * Under migration 246 this had to walk the tree, because a lock could
 * sit at any depth. Now it is one question per person: does this
 * notepad have a password at all. The cron has no browser session, so
 * a locked notepad is always shut from here — which is the right way
 * round for something that sends text to a phone.
 */
async function withholdLocked(admin: Admin, due: Pending[]): Promise<void> {
  const owners = [...new Set(due.map((r) => r.ownerId))];
  if (!owners.length) return;

  const { data } = await admin.from("note_locks")
    .select("owner_id")
    .in("owner_id", owners);
  const locked = new Set((data ?? []).map((r) => (r as { owner_id: string }).owner_id));
  if (!locked.size) return;                          // nobody locks anything

  for (const r of due) {
    if (locked.has(r.ownerId)) {
      r.body = "(locked — open your notepad to read it)";
    }
  }
}
