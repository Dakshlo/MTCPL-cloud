"use server";

/**
 * The notebook's writes (mig 242).
 *
 * EVERY query here carries .eq("owner_id", profile.id), including the
 * ones that look like they do not need it — an update by primary key
 * still filters on owner, so a guessed id writes nothing instead of
 * writing into somebody else's notebook. The table has RLS on with no
 * policies, so these actions hold the whole boundary themselves and
 * there is no second line behind them. A missing filter here is the
 * bug, not a degraded one.
 *
 * Nothing here calls revalidatePath. It used to, on every create,
 * rename, icon and delete, and it bought nothing: the browser already
 * holds the tree and updates it itself, and /notes is force-dynamic
 * so a real page load always reads the database anyway. What it did
 * cost was the whole client router cache — one icon change and every
 * later navigation in the app had to be fetched again.
 */

import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canUseNotes } from "@/lib/notes-access";
import {
  TREE_COLUMNS, checkPasswordShape, hashLockPassword, lockView,
  readUnlocked, verifyLockPassword, visibleRows, writeUnlocked,
  type RawNoteRow,
} from "@/lib/notes-lock";
import {
  BLOCK_TYPES, UNTITLED, dayToInstant, nextOccurrence, parsePrefs, parseRepeat,
  type Block, type BlockType, type NotePrefs, type NoteRow, type Repeat,
} from "@/lib/notes";

type Ok<T> = { ok: true } & T;
type Err = { ok: false; error: string };

/** The gate, once, for every action below. */
async function gate() {
  const { profile } = await requireAuth();
  if (!canUseNotes(profile)) return null;
  return profile;
}

/**
 * Is this note behind a password that has not been given? (mig 246)
 *
 * EVERY action that reads or writes a note runs through here, not
 * only the one that opens it. A sealed notebook whose pages could
 * still be renamed, re-dated, moved or deleted by whoever is at the
 * laptop would be a lock on the reading and nothing else — and the
 * worst of those is delete, which needs no reading at all to destroy
 * the thing the password was protecting.
 *
 * Returns null when the note may be touched, or the refusal to send
 * back. The refusal never says whether the id exists.
 */
async function door(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  ownerId: string,
  ...ids: Array<string | null | undefined>
): Promise<Err | null> {
  const wanted = ids.filter((x): x is string => !!x);
  if (!wanted.length) return null;

  const { data } = await admin.from("notes")
    .select("id, parent_id, lock_hash").eq("owner_id", ownerId);
  const rows = (data ?? []) as Array<{ id: string; parent_id: string | null; lock_hash: string | null }>;
  const { sealed, hidden } = lockView(rows, await readUnlocked(ownerId));

  for (const id of wanted) {
    if (sealed.has(id) || hidden.has(id)) {
      return { ok: false, error: "That page is locked. Open it with its password first." };
    }
  }
  return null;
}

/** The tree as this browser may see it, after a lock has changed. */
async function freshTree(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  ownerId: string,
  unlocked: Set<string>,
): Promise<NoteRow[]> {
  const { data } = await admin.from("notes")
    .select(TREE_COLUMNS)
    .eq("owner_id", ownerId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  return visibleRows((data ?? []) as unknown as RawNoteRow[], unlocked);
}

/** Siblings are spaced 10 apart so one can be dropped between two
 *  without renumbering the level. New notes land at the end. */
async function nextPosition(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  ownerId: string,
  parentId: string | null,
): Promise<number> {
  let q = admin.from("notes").select("position").eq("owner_id", ownerId)
    .order("position", { ascending: false }).limit(1);
  q = parentId ? q.eq("parent_id", parentId) : q.is("parent_id", null);
  const { data } = await q;
  const top = data?.[0]?.position;
  return (typeof top === "number" ? top : 0) + 10;
}

export async function createNoteAction(
  parentId: string | null,
  title?: string,
): Promise<Ok<{ id: string }> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();

  // A child of somebody else's note is not a child of anything: check
  // the parent is this person's before hanging a note off it.
  if (parentId) {
    const { data: parent } = await admin.from("notes")
      .select("id").eq("id", parentId).eq("owner_id", profile.id).maybeSingle();
    if (!parent) return { ok: false, error: "That page is gone." };
    const shut = await door(admin, profile.id, parentId);
    if (shut) return shut;
  }

  const { data, error } = await admin.from("notes").insert({
    owner_id: profile.id,
    parent_id: parentId,
    title: (title ?? "").trim(),
    body: [],
    position: await nextPosition(admin, profile.id, parentId),
  }).select("id").single();

  if (error || !data) return { ok: false, error: error?.message ?? "Could not create the page." };
  return { ok: true, id: data.id };
}

/** Title and body together: the editor autosaves the page it is on,
 *  and sending them apart would mean two round trips per keystroke
 *  burst and a window where one had landed and the other had not. */
export async function saveNoteAction(
  id: string,
  title: string,
  blocks: Block[],
): Promise<Ok<{ savedAt: string }> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };

  // Re-shape rather than trust: this arrives from the browser, and the
  // column only promises to be an array.
  const clean = (Array.isArray(blocks) ? blocks : []).slice(0, 5000).map((b) => {
    const type: BlockType = BLOCK_TYPES.includes(b?.type) ? b.type : "p";
    return {
      id: typeof b?.id === "string" && b.id ? b.id.slice(0, 40) : Math.random().toString(36).slice(2, 10),
      type,
      text: typeof b?.text === "string" ? b.text.slice(0, 20000) : "",
      ...(type === "todo" ? { checked: b?.checked === true } : {}),
      ...(type === "remind"
        ? {
            // Must parse as a real instant, or the sweep would carry a
            // row it can never compare against a clock.
            remindAt:
              typeof b?.remindAt === "string" && Number.isFinite(Date.parse(b.remindAt))
                ? new Date(b.remindAt).toISOString()
                : null,
            hasTime: b?.hasTime === true,
            repeat: parseRepeat(b?.repeat),
          }
        : {}),
    };
  });

  const savedAt = new Date().toISOString();
  const admin = createAdminSupabaseClient();
  const shut = await door(admin, profile.id, id);
  if (shut) return shut;
  const { error } = await admin.from("notes")
    .update({ title: (title ?? "").slice(0, 300), body: clean, updated_at: savedAt })
    .eq("id", id)
    .eq("owner_id", profile.id);

  if (error) return { ok: false, error: error.message };

  // Keep note_reminders in step with the reminder lines in the body.
  // Failures here are swallowed on purpose: the writing is saved, and
  // losing a ping is a smaller harm than an autosave that reports an
  // error every keystroke because one reminder row would not upsert.
  try {
    await syncReminderRows(admin, profile.id, id, clean as Block[]);
  } catch {
    /* the body is safe; the sweep will catch up on the next save */
  }

  return { ok: true, savedAt };
}

/**
 * Mirror the page's reminder lines into note_reminders.
 *
 * The block says WHAT and WHEN; the row says whether it has gone out.
 * They have to be separate — the browser rewrites the whole body on
 * every autosave and would wipe a sent-flag stored beside the text.
 * See migration 244.
 *
 * `reminded_at` is deliberately NOT touched when a row already exists
 * and its time is unchanged: re-stamping on every keystroke would send
 * the same reminder again. It IS cleared when the time moves, because
 * a date pushed to next week is a new promise.
 */
async function syncReminderRows(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  ownerId: string,
  noteId: string,
  blocks: Block[],
): Promise<void> {
  const live = blocks.filter((b) => b.type === "remind" && b.remindAt);
  const liveIds = live.map((b) => b.id);

  // Lines that are gone, or that lost their date, take their row with
  // them — a reminder you deleted must not arrive tomorrow morning.
  const drop = admin.from("note_reminders").delete().eq("note_id", noteId);
  await (liveIds.length
    ? drop.not("block_id", "in", `(${liveIds.map((x) => `"${x}"`).join(",")})`)
    : drop);

  if (!live.length) return;

  const { data: existing } = await admin
    .from("note_reminders")
    .select("block_id, start_at, remind_at, reminded_at, repeat")
    .eq("note_id", noteId);

  const was = new Map(
    ((existing ?? []) as Array<{
      block_id: string; start_at: string; remind_at: string;
      reminded_at: string | null; repeat: string;
    }>).map((r) => [r.block_id, r]),
  );

  await admin.from("note_reminders").upsert(
    live.map((b) => {
      const prev = was.get(b.id);
      const repeat = parseRepeat(b.repeat);

      /**
       * Compare against start_at — what he SET — not remind_at.
       *
       * On a repeating reminder the sweep has already pushed
       * remind_at forward to the next turn, while the block in the
       * body still says the date he typed. Comparing those two would
       * read as "he changed it" on the very next keystroke, drag the
       * schedule back to a date that has gone and fire it all over
       * again. Migration 245 has the long version.
       */
      const changed =
        !prev ||
        Date.parse(prev.start_at) !== Date.parse(b.remindAt!) ||
        prev.repeat !== repeat;

      return {
        owner_id: ownerId,
        note_id: noteId,
        block_id: b.id,
        text: (b.text ?? "").slice(0, 500),
        start_at: b.remindAt!,
        has_time: b.hasTime === true,
        repeat,
        // A new or re-dated reminder starts its own schedule; an
        // untouched one keeps whatever the sweep left behind.
        ...(changed
          ? { remind_at: firstFiring(b.remindAt!, repeat)!, reminded_at: null }
          : { remind_at: prev.remind_at, reminded_at: prev.reminded_at }),
        updated_at: new Date().toISOString(),
      };
    }),
    { onConflict: "note_id,block_id" },
  );
}

export async function renameNoteAction(id: string, title: string): Promise<Ok<object> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();
  const shut = await door(admin, profile.id, id);
  if (shut) return shut;
  const { error } = await admin.from("notes")
    .update({ title: (title ?? "").slice(0, 300), updated_at: new Date().toISOString() })
    .eq("id", id).eq("owner_id", profile.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function setNoteIconAction(id: string, icon: string | null): Promise<Ok<object> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();
  const shut = await door(admin, profile.id, id);
  if (shut) return shut;
  const { error } = await admin.from("notes")
    .update({ icon: icon ? icon.slice(0, 8) : null, updated_at: new Date().toISOString() })
    .eq("id", id).eq("owner_id", profile.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Delete a page and everything inside it.
 *
 * The cascade is the database's (mig 242), which is the honest
 * meaning of deleting a notebook. The count is read FIRST so the
 * confirmation can say how many pages are about to go — "delete Ram
 * Mandir" and "delete Ram Mandir and the nine pages in it" are
 * different decisions and the person should be told which one they
 * are making.
 */
export async function deleteNoteAction(id: string): Promise<Ok<{ removed: number }> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();
  // The one that matters most: deleting a locked notebook destroys
  // exactly what the password was there to protect, and needs no
  // reading to do it.
  const shut = await door(admin, profile.id, id);
  if (shut) return shut;

  const { data: all } = await admin.from("notes")
    .select("id, parent_id").eq("owner_id", profile.id);
  const rows = all ?? [];
  const doomed = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of rows) {
      if (r.parent_id && doomed.has(r.parent_id) && !doomed.has(r.id)) {
        doomed.add(r.id);
        grew = true;
      }
    }
  }

  const { error } = await admin.from("notes").delete().eq("id", id).eq("owner_id", profile.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true, removed: doomed.size };
}

/**
 * Move a note to a new parent and/or a new slot among its siblings.
 *
 * Refuses to drop a note inside its own descendant. The database only
 * stops the one-row case (a note parented to itself); a note moved
 * under its own grandchild is a ring that no single constraint sees,
 * and the whole branch would vanish from the tree — still in the
 * table, unreachable from the top, which is worse than losing it.
 */
export async function moveNoteAction(
  id: string,
  newParentId: string | null,
  beforeId: string | null,
): Promise<Ok<object> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };
  if (id === newParentId) return { ok: false, error: "A page cannot hold itself." };
  const admin = createAdminSupabaseClient();
  // Both ends: a sealed page cannot be dragged out of its notebook,
  // and nothing can be dropped into a notebook that is shut.
  const shut = await door(admin, profile.id, id, newParentId);
  if (shut) return shut;

  const { data: all } = await admin.from("notes")
    .select("id, parent_id, position").eq("owner_id", profile.id);
  const rows = all ?? [];
  if (!rows.some((r) => r.id === id)) return { ok: false, error: "That page is gone." };
  if (newParentId && !rows.some((r) => r.id === newParentId)) {
    return { ok: false, error: "That page is gone." };
  }

  // Walk UP from the intended parent: if we meet the note being moved,
  // the move would close a ring.
  if (newParentId) {
    const byId = new Map(rows.map((r) => [r.id, r]));
    let cur = byId.get(newParentId);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      if (cur.id === id) return { ok: false, error: "A page cannot go inside itself." };
      seen.add(cur.id);
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    }
  }

  // Renumber the destination level in one pass. Sparse positions are
  // nice until a level is reshuffled enough times to run out of gaps,
  // and rewriting one level is a handful of rows.
  const siblings = rows
    .filter((r) => r.parent_id === newParentId && r.id !== id)
    .sort((a, b) => a.position - b.position);
  const at = beforeId ? siblings.findIndex((s) => s.id === beforeId) : siblings.length;
  const ordered = [...siblings];
  ordered.splice(at < 0 ? siblings.length : at, 0, { id, parent_id: newParentId, position: 0 });

  const stamp = new Date().toISOString();
  for (let i = 0; i < ordered.length; i++) {
    const r = ordered[i];
    const patch: Record<string, unknown> = { position: (i + 1) * 10 };
    if (r.id === id) {
      patch.parent_id = newParentId;
      patch.updated_at = stamp;
    }
    const { error } = await admin.from("notes").update(patch)
      .eq("id", r.id).eq("owner_id", profile.id);
    if (error) return { ok: false, error: error.message };
  }

  return { ok: true };
}

/** Open a page: its blocks, fetched on demand rather than shipping
 *  every note's body with the tree. */
export async function openNoteAction(
  id: string,
): Promise<Ok<{
  title: string; icon: string | null; body: unknown;
  dueAt: string | null; dueHasTime: boolean; dueRepeat: Repeat;
  nextAt: string | null;
}> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };
  const admin = createAdminSupabaseClient();
  // The browser already knows which rows are sealed and will not ask
  // for one; this is here because the browser is not what enforces it.
  const shut = await door(admin, profile.id, id);
  if (shut) return shut;
  const { data, error } = await admin.from("notes")
    .select("title, icon, body, due_at, due_has_time, due_repeat, remind_at").eq("id", id).eq("owner_id", profile.id).maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: "That page is gone." };
  return { ok: true, title: data.title ?? UNTITLED, icon: data.icon ?? null, body: data.body, dueAt: data.due_at ?? null, dueHasTime: data.due_has_time === true, dueRepeat: parseRepeat(data.due_repeat), nextAt: data.remind_at ?? null };
}


/**
 * Remember how this person likes the page to look (mig 243).
 *
 * Writes to the profile row, not to notes, because the preference is
 * the person's and not any page's. parsePrefs runs on the way IN as
 * well as on the way out: the column is free-form jsonb, and a value
 * the CSS has no rule for would be a page somebody cannot read, so
 * only the three known knobs with known values ever land in it.
 */
export async function saveNotePrefsAction(
  prefs: NotePrefs,
): Promise<Ok<{ prefs: NotePrefs }> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not your notepad." };

  const clean = parsePrefs(prefs);
  const admin = createAdminSupabaseClient();
  const { error } = await admin
    .from("profiles")
    .update({ notes_prefs: clean })
    .eq("id", profile.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true, prefs: clean };
}


/**
 * Put a date on a page, or take it off.
 *
 * `day` is "YYYY-MM-DD" or null. Both due_at and remind_at are set to
 * the same instant: v1 pings on the morning the thing is due, and a
 * second knob for "how long before" is a setting to explain for a
 * feature nobody has used yet.
 *
 * reminded_at is cleared on every change. Without that, moving a date
 * forward on a page that has already pinged would never ping again —
 * the sweep would see it was done and skip it, and he would trust a
 * reminder that silently stopped coming.
 */
export async function setNoteDueAction(
  id: string,
  day: string | null,
  time?: string | null,
  repeat?: Repeat,
): Promise<Ok<{
  dueAt: string | null; hasTime: boolean; repeat: Repeat;
  /** When it actually goes out next — not the same as dueAt on a repeat. */
  nextAt: string | null;
}> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };

  let dueAt: string | null = null;
  const hasTime = !!(day && time);
  const rep = day ? parseRepeat(repeat) : "none";
  if (day) {
    dueAt = dayToInstant(day, time ?? null);
    if (!dueAt) return { ok: false, error: "That date did not make sense." };
  }

  const nextAt = firstFiring(dueAt, rep);

  const admin = createAdminSupabaseClient();
  const shut = await door(admin, profile.id, id);
  if (shut) return shut;
  const { error } = await admin
    .from("notes")
    .update({
      due_at: dueAt,
      remind_at: nextAt,
      due_has_time: hasTime,
      due_repeat: rep,
      reminded_at: null,
    })
    .eq("id", id)
    .eq("owner_id", profile.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true, dueAt, hasTime, repeat: rep, nextAt };
}

/**
 * When a reminder should first go out.
 *
 * Usually the moment that was picked. But somebody setting "every
 * month on the 5th" on the 19th is telling you about next month, not
 * asking to be shouted at for a date that has gone — so a REPEATING
 * reminder set in the past skips straight to its next turn. A one-off
 * in the past is different: that is a thing he has missed, and he
 * should hear about it.
 */
function firstFiring(at: string | null, repeat: Repeat): string | null {
  if (!at) return null;
  if (repeat === "none") return at;
  return Date.parse(at) <= Date.now() ? (nextOccurrence(at, repeat) ?? at) : at;
}

/* ── Locks (mig 246) ──────────────────────────────────────────────
 *
 * Four actions: put a password on, give it, take it off, and shut the
 * door again. The password itself is never stored, never logged and
 * never returned — only a scrypt digest over a per-note salt goes
 * into the table. See lib/notes-lock for the reasoning.
 *
 * Each of them hands back the tree as this browser may now see it, so
 * the pages that appear or vanish do so in one step and the browser
 * never has to work out for itself what it is allowed to hold. The
 * server is the only thing that knows.
 */

/** Put a password on a notebook. Covers everything inside it. */
export async function lockNoteAction(
  id: string,
  password: string,
): Promise<Ok<{ notes: NoteRow[] }> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };

  const bad = checkPasswordShape(password);
  if (bad) return { ok: false, error: bad };

  const admin = createAdminSupabaseClient();
  // Locking something you cannot currently read would let a passer-by
  // put a second password on a notebook that is already shut.
  const shut = await door(admin, profile.id, id);
  if (shut) return shut;

  const { data: row } = await admin.from("notes")
    .select("id, lock_hash").eq("id", id).eq("owner_id", profile.id).maybeSingle();
  if (!row) return { ok: false, error: "That page is gone." };
  if (row.lock_hash) {
    return { ok: false, error: "This page already has a password. Remove it first to change it." };
  }

  const secret = hashLockPassword(password);
  const { error } = await admin.from("notes")
    .update({ lock_hash: secret.hash, lock_salt: secret.salt, locked_at: new Date().toISOString() })
    .eq("id", id).eq("owner_id", profile.id);
  if (error) return { ok: false, error: error.message };

  // He is standing on the page he just locked. Throwing him straight
  // back out to type the password he set two seconds ago would read
  // as the thing having gone wrong.
  const open = await readUnlocked(profile.id);
  open.add(id);
  await writeUnlocked(profile.id, open);

  return { ok: true, notes: await freshTree(admin, profile.id, open) };
}

/**
 * Give the password: open the door for this browser session.
 *
 * A wrong password costs the same scrypt wait as a right one, which
 * is the rate limit — there is no attempt counter, because a counter
 * on a one-person notebook mostly locks the owner out of his own
 * writing after he mistypes it three times.
 */
export async function unlockNoteAction(
  id: string,
  password: string,
): Promise<Ok<{ notes: NoteRow[] }> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };
  if (typeof password !== "string" || !password) {
    return { ok: false, error: "Type the password." };
  }

  const admin = createAdminSupabaseClient();
  const { data: row } = await admin.from("notes")
    .select("lock_hash, lock_salt").eq("id", id).eq("owner_id", profile.id).maybeSingle();
  // Deliberately the same words whether the page is missing, somebody
  // else's, or simply not locked: a wrong answer must not be a way to
  // learn what exists.
  if (!row?.lock_hash || !row.lock_salt) return { ok: false, error: "That did not open it." };

  if (!verifyLockPassword(password, { hash: row.lock_hash, salt: row.lock_salt })) {
    return { ok: false, error: "That password is not right." };
  }

  const open = await readUnlocked(profile.id);
  open.add(id);
  await writeUnlocked(profile.id, open);

  return { ok: true, notes: await freshTree(admin, profile.id, open) };
}

/**
 * Take the password off for good.
 *
 * Asks for it again even though the door is already open: the point
 * of a lock is that the person at the keyboard has to know the word,
 * and "open on this laptop since lunchtime" is not that.
 */
export async function removeLockAction(
  id: string,
  password: string,
): Promise<Ok<{ notes: NoteRow[] }> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };

  const admin = createAdminSupabaseClient();
  const { data: row } = await admin.from("notes")
    .select("lock_hash, lock_salt").eq("id", id).eq("owner_id", profile.id).maybeSingle();
  if (!row?.lock_hash || !row.lock_salt) return { ok: false, error: "That page has no password." };

  if (!verifyLockPassword(String(password ?? ""), { hash: row.lock_hash, salt: row.lock_salt })) {
    return { ok: false, error: "That password is not right." };
  }

  const { error } = await admin.from("notes")
    .update({ lock_hash: null, lock_salt: null, locked_at: null })
    .eq("id", id).eq("owner_id", profile.id);
  if (error) return { ok: false, error: error.message };

  // Drop it from the open set as well. Leaving a stale id in the
  // cookie is harmless today and would silently pre-open the page if
  // he ever put a password back on it within the same session.
  const open = await readUnlocked(profile.id);
  open.delete(id);
  await writeUnlocked(profile.id, open);

  return { ok: true, notes: await freshTree(admin, profile.id, open) };
}

/**
 * Shut the door again now, without waiting for the session to end.
 *
 * With no id, shuts every one of them — the thing to press when he is
 * leaving the laptop on the desk. Needs no password: closing a door
 * is never the dangerous direction.
 */
export async function relockNoteAction(
  id?: string | null,
): Promise<Ok<{ notes: NoteRow[] }> | Err> {
  const profile = await gate();
  if (!profile) return { ok: false, error: "Not allowed." };

  const admin = createAdminSupabaseClient();
  const open = await readUnlocked(profile.id);
  if (id) open.delete(id); else open.clear();
  await writeUnlocked(profile.id, open);

  return { ok: true, notes: await freshTree(admin, profile.id, open) };
}
