/**
 * Clock and calendar for the work register.
 *
 * A PLAIN module on purpose — no "use client". The page is a server
 * component and the board is a client one, and both need the same
 * idea of when a day starts. Importing a value out of a "use client"
 * module into a server component hands you a client-reference proxy
 * that explodes at runtime and type-checks perfectly on the way.
 *
 * Everything here is Asia/Kolkata as a fixed +05:30. India has no
 * daylight saving, so the offset is a constant rather than something
 * to look up — and the server runs in UTC, where "today" is the wrong
 * day for five and a half hours of every evening.
 */

export const IST_MS = 5.5 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

/** The IST calendar day a moment falls in: "2026-12-22". */
export function istDay(at: Date | string | number): string {
  const t = at instanceof Date ? at : new Date(at);
  return new Date(t.getTime() + IST_MS).toISOString().slice(0, 10);
}

export function todayIst(): string {
  return istDay(new Date());
}

/** The real instants an IST day runs between — [from, to). */
export function istDayRange(day: string): { from: Date; to: Date } {
  const from = new Date(`${day}T00:00:00+05:30`);
  return { from, to: new Date(from.getTime() + DAY_MS) };
}

export function shiftDay(day: string, by: number): string {
  const { from } = istDayRange(day);
  return istDay(new Date(from.getTime() + by * DAY_MS));
}

/** Is this a day string we are willing to look up? */
export function isDay(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s)
    && !Number.isNaN(new Date(`${s}T00:00:00+05:30`).getTime());
}

/* ── Reading them out ─────────────────────────────────────────── */

const IST = "Asia/Kolkata" as const;

/** "2:10 pm" */
export function fmtClock(at: string | Date | number): string {
  return new Date(at)
    .toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase();
}

/** "Mon 22 Dec", or "Today" / "Yesterday" where that reads better. */
export function fmtDayLabel(day: string): string {
  const today = todayIst();
  if (day === today) return "Today";
  if (day === shiftDay(today, -1)) return "Yesterday";
  return new Date(`${day}T12:00:00+05:30`).toLocaleDateString("en-IN", {
    timeZone: IST, weekday: "short", day: "numeric", month: "short",
  });
}

/** "Mon 22 December 2026" — the long one, under the heading. */
export function fmtDayFull(day: string): string {
  return new Date(`${day}T12:00:00+05:30`).toLocaleDateString("en-IN", {
    timeZone: IST, weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
}

/** "4h 20m", "45m", "0m". Never "4.33 hours" — nobody reads that. */
export function fmtDur(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m}m`;
  if (!m) return `${h}h`;
  return `${h}h ${m}m`;
}

/** The value a datetime-local input wants, for a moment, in IST. */
export function toLocalInput(at: string | Date | number): string {
  return new Date(new Date(at).getTime() + IST_MS).toISOString().slice(0, 16);
}

/**
 * Back the other way: what the box says, read as IST.
 *
 * Deliberately NOT `new Date(value)`, which reads it in whatever zone
 * the laptop is set to. Everyone here is in India; a machine left on
 * another clock should not quietly file an afternoon under the wrong
 * day.
 */
export function fromLocalInput(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const d = new Date(`${value.slice(0, 16)}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/* ── How much of a day was actually worked ────────────────────── */

export type Span = { from: number; to: number };

/**
 * Time COVERED by these spans, counting overlap once.
 *
 * Not a sum. Start a drawing at 2, get pulled onto a quotation at 3,
 * stop both at 5, and adding the two gives five hours inside a
 * three-hour afternoon. A total like that falls apart the moment the
 * person you are showing it to does the arithmetic — which is the one
 * situation this register exists for.
 */
export function coveredMs(spans: Span[]): number {
  const live = spans.filter((s) => s.to > s.from).sort((a, b) => a.from - b.from);
  let total = 0;
  let from = 0;
  let to = -1;
  for (const s of live) {
    if (s.from > to) {
      if (to > from) total += to - from;
      from = s.from;
      to = s.to;
    } else if (s.to > to) {
      to = s.to;
    }
  }
  if (to > from) total += to - from;
  return total;
}
