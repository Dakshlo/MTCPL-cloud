// My Day — a personal register of what was worked on, and when (mig 248).
//
// Daksh only for now. requireAuth sends everybody else back to their
// own landing page rather than showing them a door they cannot open.

import { requireAuth } from "@/lib/auth";
import { loadRecentTitles, loadWorkDays } from "./_data";
import { isDay, todayIst } from "./_time";
import { WorkLogClient } from "./worklog-client";
import { WorkLogStyles } from "./worklog-styles";

export const dynamic = "force-dynamic";

export default async function WorkLogPage({
  searchParams,
}: {
  searchParams: Promise<{ d?: string }>;
}) {
  const { profile } = await requireAuth(["developer"]);
  const sp = await searchParams;

  // A typed-in ?d= is not trusted to be a date, and tomorrow is not a
  // day you can have worked yet.
  const asked = isDay(sp?.d) ? sp.d : todayIst();
  const day = asked > todayIst() ? todayIst() : asked;

  const [entries, recent] = await Promise.all([
    loadWorkDays(profile.id, day),
    loadRecentTitles(profile.id),
  ]);

  return (
    <section className="allow-portrait">
      <WorkLogStyles />
      <WorkLogClient entries={entries} day={day} recent={recent} />
    </section>
  );
}
