import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { istDayRange, shiftDay } from "./_time";

export type WorkEntry = {
  id: string;
  title: string;
  detail: string | null;
  started_at: string;
  /** null = still running. That IS the status; there is no column. */
  ended_at: string | null;
};

/** How many days the strip across the top shows, the open one last. */
export const WEEK = 7;

/**
 * Everything the register needs to draw one day.
 *
 * Deliberately one window rather than one query per thing: the day
 * list, the week strip and the running card are three views of the
 * same handful of rows, and fetching them three times only invites
 * the three of them to disagree.
 *
 * The window is "overlapping", not "starting inside" — a stretch that
 * began at 11pm and ran past midnight belongs to both days it touches,
 * and a register that drops it has lost the night somebody worked.
 */
export async function loadWorkDays(ownerId: string, day: string): Promise<WorkEntry[]> {
  const admin = createAdminSupabaseClient();
  const from = istDayRange(shiftDay(day, -(WEEK - 1))).from.toISOString();
  const to = istDayRange(day).to.toISOString();

  const [windowRes, runningRes] = await Promise.all([
    admin
      .from("work_log")
      .select("id, title, detail, started_at, ended_at")
      .eq("owner_id", ownerId)
      .lt("started_at", to)
      .or(`ended_at.is.null,ended_at.gt.${from}`)
      .order("started_at", { ascending: true }),
    // Anything still running, however long ago it started. A job left
    // open since last week has to reach the card that offers to stop
    // it, or it never gets stopped.
    admin
      .from("work_log")
      .select("id, title, detail, started_at, ended_at")
      .eq("owner_id", ownerId)
      .is("ended_at", null)
      .order("started_at", { ascending: true }),
  ]);

  const byId = new Map<string, WorkEntry>();
  for (const r of [...(windowRes.data ?? []), ...(runningRes.data ?? [])] as WorkEntry[]) {
    byId.set(r.id, r);
  }
  return [...byId.values()].sort((a, b) => a.started_at.localeCompare(b.started_at));
}

/** What you were last working on — the suggestion under the start box. */
export async function loadRecentTitles(ownerId: string, limit = 8): Promise<string[]> {
  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("work_log")
    .select("title")
    .eq("owner_id", ownerId)
    .order("started_at", { ascending: false })
    .limit(60);

  const seen: string[] = [];
  for (const r of (data ?? []) as Array<{ title: string }>) {
    const t = r.title.trim();
    if (t && !seen.some((s) => s.toLowerCase() === t.toLowerCase())) seen.push(t);
    if (seen.length >= limit) break;
  }
  return seen;
}
