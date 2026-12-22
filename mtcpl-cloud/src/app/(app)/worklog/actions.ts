"use server";

// Writes for the work register (mig 248).
//
// Every one of these starts with requireAuth and then writes with
// owner_id = the person asking. The table carries RLS with no
// policies, so these filters ARE the privacy — an update or a delete
// that matched on id alone would reach into somebody else's day the
// moment an id leaked.

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canUseWorkLog } from "@/lib/worklog-access";

type Ok<T> = { ok: true } & T;
type Err = { ok: false; error: string };

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Who is asking, refused unless the register is theirs to have. */
async function mine() {
  const { profile } = await requireAuth();
  if (!profile || !canUseWorkLog(profile)) {
    throw new Error("This register is not yours to open.");
  }
  return profile;
}

/**
 * A moment, read out of the form.
 *
 * The client sends real ISO instants, already resolved from IST —
 * see fromLocalInput in _time. Nothing here re-interprets a wall
 * clock, because there is exactly one place that should know what
 * +05:30 means and this is not it.
 */
function moment(raw: string): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  // A guard against a slipped finger in a date box, not a policy: a
  // day ahead is still allowed, a decade is not.
  const now = Date.now();
  if (d.getTime() > now + 36 * 3_600_000) return null;
  if (d.getTime() < Date.parse("2020-01-01T00:00:00Z")) return null;
  return d;
}

function titleOf(f: FormData): string | null {
  const t = txt(f, "title").slice(0, 200);
  return t || null;
}

/** Clock on. */
export async function startWorkAction(formData: FormData): Promise<Ok<{ id: string }> | Err> {
  const profile = await mine();
  const title = titleOf(formData);
  if (!title) return { ok: false, error: "What did you start? Give it a name." };

  const startedRaw = txt(formData, "started_at");
  const started = startedRaw ? moment(startedRaw) : new Date();
  if (!started) return { ok: false, error: "That start time does not look right." };

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("work_log")
    .insert({
      owner_id: profile.id,
      title,
      detail: txt(formData, "detail").slice(0, 2000) || null,
      started_at: started.toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message || "Could not start it." };

  revalidatePath("/worklog");
  return { ok: true, id: data.id };
}

/** Clock off. */
export async function stopWorkAction(formData: FormData): Promise<Ok<object> | Err> {
  const profile = await mine();
  const id = txt(formData, "id");
  if (!id) return { ok: false, error: "Which one?" };

  const endedRaw = txt(formData, "ended_at");
  const ended = endedRaw ? moment(endedRaw) : new Date();
  if (!ended) return { ok: false, error: "That finish time does not look right." };

  const admin = createAdminSupabaseClient();
  const { data: row } = await admin
    .from("work_log")
    .select("started_at")
    .eq("id", id)
    .eq("owner_id", profile.id)
    .maybeSingle();
  if (!row) return { ok: false, error: "That entry is not in your register." };

  if (ended.getTime() < Date.parse((row as { started_at: string }).started_at)) {
    return { ok: false, error: "It cannot finish before it started." };
  }

  const { error } = await admin
    .from("work_log")
    .update({ ended_at: ended.toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("owner_id", profile.id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/worklog");
  return { ok: true };
}

/**
 * Write one down, or correct one.
 *
 * Does both because they are the same form: you rarely log the moment
 * you sit down, so "add what I did this morning" and "the start was
 * actually half two" have to be the same two boxes.
 */
export async function saveWorkAction(formData: FormData): Promise<Ok<{ id: string }> | Err> {
  const profile = await mine();
  const id = txt(formData, "id");
  const title = titleOf(formData);
  if (!title) return { ok: false, error: "Give it a name." };

  const started = moment(txt(formData, "started_at"));
  if (!started) return { ok: false, error: "That start time does not look right." };

  const endedRaw = txt(formData, "ended_at");
  const ended = endedRaw ? moment(endedRaw) : null;
  if (endedRaw && !ended) return { ok: false, error: "That finish time does not look right." };
  if (ended && ended.getTime() < started.getTime()) {
    return { ok: false, error: "It cannot finish before it started." };
  }

  const patch = {
    title,
    detail: txt(formData, "detail").slice(0, 2000) || null,
    started_at: started.toISOString(),
    ended_at: ended ? ended.toISOString() : null,
    updated_at: new Date().toISOString(),
  };

  const admin = createAdminSupabaseClient();
  if (id) {
    const { error } = await admin
      .from("work_log")
      .update(patch)
      .eq("id", id)
      .eq("owner_id", profile.id);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/worklog");
    return { ok: true, id };
  }

  const { data, error } = await admin
    .from("work_log")
    .insert({ ...patch, owner_id: profile.id })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message || "Could not save it." };

  revalidatePath("/worklog");
  return { ok: true, id: data.id };
}

export async function deleteWorkAction(formData: FormData): Promise<Ok<object> | Err> {
  const profile = await mine();
  const id = txt(formData, "id");
  if (!id) return { ok: false, error: "Which one?" };

  const admin = createAdminSupabaseClient();
  const { error } = await admin
    .from("work_log")
    .delete()
    .eq("id", id)
    .eq("owner_id", profile.id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/worklog");
  return { ok: true };
}
