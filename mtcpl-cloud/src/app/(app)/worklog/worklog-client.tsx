"use client";

/**
 * My Day — a register of what was worked on, and when.
 *
 * The order on the page is the order of the questions you actually
 * ask it: what am I on right now, what am I starting next, and what
 * has today been. The last one is the reason it exists — it is the
 * screen you turn round when somebody asks why a job did not get
 * done, so it has to read like a day rather than like a database.
 */

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  coveredMs, fmtClock, fmtDayFull, fmtDayLabel, fmtDur,
  fromLocalInput, istDay, istDayRange, shiftDay, toLocalInput, todayIst,
  type Span,
} from "./_time";
import type { WorkEntry } from "./_data";
import { deleteWorkAction, saveWorkAction, startWorkAction, stopWorkAction } from "./actions";

const WEEK = 7;

/** How often the running clocks redraw. The face shows minutes, so a
 *  tick a second would be thirty times the work for the same picture. */
const TICK_MS = 15_000;

type Draft = {
  id?: string;
  title: string;
  detail: string;
  started_at: string;
  ended_at: string;
};

export function WorkLogClient({
  entries, day, recent,
}: {
  entries: WorkEntry[];
  day: string;
  recent: string[];
}) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, []);

  const isToday = day === todayIst();
  const { from: dayFrom, to: dayTo } = useMemo(() => istDayRange(day), [day]);

  const span = (e: WorkEntry): Span => ({
    from: Date.parse(e.started_at),
    // Running: it has lasted until this moment, and no further. Letting
    // it run to the end of the day would bill an evening nobody has
    // worked yet.
    to: e.ended_at ? Date.parse(e.ended_at) : Math.max(Date.parse(e.started_at), now),
  });

  const running = useMemo(
    () => entries.filter((e) => !e.ended_at).sort((a, b) => b.started_at.localeCompare(a.started_at)),
    [entries],
  );

  /** On this day = overlapping it. A stretch that ran past midnight
   *  belongs to both days it touched, not only the one it began in. */
  const ofDay = useMemo(() => {
    const f = dayFrom.getTime();
    const t = dayTo.getTime();
    return entries
      .filter((e) => { const s = span(e); return s.from < t && s.to > f; })
      .sort((a, b) => a.started_at.localeCompare(b.started_at));
  }, [entries, dayFrom, dayTo, now]);

  /** Clipped to the day, so a night that crossed midnight is counted
   *  on each side for the part that actually fell there. */
  const dayTotal = useMemo(() => {
    const f = dayFrom.getTime();
    const t = dayTo.getTime();
    return coveredMs(ofDay.map((e) => {
      const s = span(e);
      return { from: Math.max(s.from, f), to: Math.min(s.to, t) };
    }));
  }, [ofDay, dayFrom, dayTo, now]);

  const week = useMemo(() => {
    const days: Array<{ day: string; ms: number }> = [];
    for (let i = WEEK - 1; i >= 0; i--) {
      const d = shiftDay(day, -i);
      const { from, to } = istDayRange(d);
      const f = from.getTime();
      const t = to.getTime();
      days.push({
        day: d,
        ms: coveredMs(entries.map((e) => {
          const s = span(e);
          return { from: Math.max(s.from, f), to: Math.min(s.to, t) };
        })),
      });
    }
    return days;
  }, [entries, day, now]);

  const go = (d: string) => router.push(`/worklog?d=${d}`);

  const stop = (e: WorkEntry) => {
    setErr(null);
    const fd = new FormData();
    fd.set("id", e.id);
    void stopWorkAction(fd).then((r) => {
      if (!r.ok) { setErr(r.error); return; }
      router.refresh();
    });
  };

  return (
    <div className="wl-wrap">
      <header className="wl-head">
        <div>
          <h1 className="wl-h1">My Day</h1>
          <div className="wl-sub">{fmtDayFull(day)}</div>
        </div>
        <div className="wl-nav">
          <button type="button" className="wl-btn" onClick={() => go(shiftDay(day, -1))} aria-label="The day before">‹</button>
          <button
            type="button"
            className={`wl-btn${isToday ? " wl-btn--on" : ""}`}
            onClick={() => go(todayIst())}
            disabled={isToday}
          >
            Today
          </button>
          <button
            type="button"
            className="wl-btn"
            onClick={() => go(shiftDay(day, 1))}
            disabled={isToday}
            aria-label="The day after"
          >
            ›
          </button>
        </div>
      </header>

      <WeekStrip week={week} day={day} go={go} />

      {err && <div className="wl-err">{err}</div>}

      {running.length > 0 && (
        <section className="wl-live">
          {running.map((e) => (
            <article key={e.id} className="wl-live-card">
              <div className="wl-live-dot" aria-hidden />
              <div className="wl-live-main">
                <div className="wl-live-label">Running now</div>
                <div className="wl-live-title">{e.title}</div>
                <div className="wl-live-meta">
                  since {fmtClock(e.started_at)}
                  {istDay(e.started_at) !== todayIst() && ` · ${fmtDayLabel(istDay(e.started_at))}`}
                </div>
              </div>
              <div className="wl-live-right">
                <div className="wl-live-clock">{fmtDur(Math.max(0, now - Date.parse(e.started_at)))}</div>
                <button type="button" className="wl-btn wl-btn--go" onClick={() => stop(e)}>Done</button>
              </div>
            </article>
          ))}
        </section>
      )}

      <StartBox recent={recent} onErr={setErr} />

      <section className="wl-dayp">
        <div className="wl-dayp-h">
          <span>{fmtDayLabel(day)}</span>
          <span className="wl-dayp-tot">
            {/* "worked", not "across", because the figure is time
                covered IN THIS DAY — a job that ran past midnight
                shows its own full length on its row, and only the
                part that fell here counts towards this. */}
            {ofDay.length === 0
              ? "nothing written down"
              : `${fmtDur(dayTotal)} worked · ${ofDay.length} ${ofDay.length === 1 ? "job" : "jobs"}`}
          </span>
        </div>

        {ofDay.length === 0 ? (
          <div className="wl-empty">
            Nothing here yet.
            {isToday
              ? " Type what you have started at the top — the clock does the rest."
              : " Use “Write one down” for work you did and did not log."}
          </div>
        ) : (
          <ol className="wl-list">
            {ofDay.map((e, i) => {
              const s = span(e);
              const prev = i > 0 ? span(ofDay[i - 1]) : null;
              const gap = prev && s.from > prev.to ? s.from - prev.to : 0;
              return (
                <li key={e.id}>
                  {/* A quiet one. A register that paints over its gaps
                      is a register nobody can argue from, this person
                      included. */}
                  {gap > 5 * 60_000 && <div className="wl-gap">{fmtDur(gap)} unaccounted</div>}
                  <Row
                    e={e}
                    day={day}
                    runningNow={!e.ended_at}
                    ms={s.to - s.from}
                    onEdit={() => setDraft({
                      id: e.id,
                      title: e.title,
                      detail: e.detail ?? "",
                      started_at: toLocalInput(e.started_at),
                      ended_at: e.ended_at ? toLocalInput(e.ended_at) : "",
                    })}
                    onStop={() => stop(e)}
                  />
                </li>
              );
            })}
          </ol>
        )}

        <button
          type="button"
          className="wl-add"
          onClick={() => setDraft({
            title: "",
            detail: "",
            started_at: toLocalInput(new Date(Math.min(Date.now(), dayTo.getTime() - 60_000))),
            ended_at: "",
          })}
        >
          ＋ Write one down
        </button>
      </section>

      {draft && (
        <EntrySheet
          draft={draft}
          close={() => setDraft(null)}
          done={() => { setDraft(null); router.refresh(); }}
        />
      )}
    </div>
  );
}

/* ── The week across the top ──────────────────────────────────── */

function WeekStrip({
  week, day, go,
}: { week: Array<{ day: string; ms: number }>; day: string; go: (d: string) => void }) {
  // Scaled against the busiest of the seven, with a floor so a quiet
  // week does not draw one tall bar and six slivers.
  const peak = Math.max(6 * 3_600_000, ...week.map((w) => w.ms));
  return (
    <div className="wl-week">
      {week.map((w) => {
        const h = Math.round((w.ms / peak) * 100);
        return (
          <button
            key={w.day}
            type="button"
            className={`wl-wk${w.day === day ? " wl-wk--on" : ""}`}
            onClick={() => go(w.day)}
            title={`${fmtDayLabel(w.day)} — ${w.ms ? fmtDur(w.ms) : "nothing written down"}`}
          >
            <span className="wl-wk-bar"><span style={{ height: `${Math.max(w.ms ? 6 : 0, h)}%` }} /></span>
            <span className="wl-wk-d">
              {new Date(`${w.day}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "narrow" })}
            </span>
            <span className="wl-wk-n">{w.ms ? fmtDur(w.ms) : "—"}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ── One line of the day ──────────────────────────────────────── */

function Row({
  e, day, ms, runningNow, onEdit, onStop,
}: {
  e: WorkEntry; day: string; ms: number; runningNow: boolean;
  onEdit: () => void; onStop: () => void;
}) {
  // Marked against the day you are LOOKING at, not against the entry's
  // own start. A stretch that ran from ten at night until one in the
  // morning shows on both days, and on the second of them a bare
  // "10:00 pm" at the top of the list reads as if the day began in
  // the evening.
  const began = istDay(e.started_at);
  const ends = e.ended_at ? istDay(e.ended_at) : null;
  return (
    <div className={`wl-row${runningNow ? " wl-row--live" : ""}`}>
      <div className="wl-when">
        <span>
          {began !== day && <i className="wl-cross" title={`Started ${fmtDayLabel(began)}`}>−1d </i>}
          {fmtClock(e.started_at)}
        </span>
        <span className="wl-when-to">
          {e.ended_at ? fmtClock(e.ended_at) : "now"}
          {ends && ends !== day && <i className="wl-cross" title={`Finished ${fmtDayLabel(ends)}`}> +1d</i>}
        </span>
      </div>
      <div className="wl-rail" aria-hidden><span /></div>
      <div className="wl-body">
        <button type="button" className="wl-title" onClick={onEdit} title="Change this one">
          {e.title}
        </button>
        {e.detail && <div className="wl-detail">{e.detail}</div>}
      </div>
      <div className="wl-right">
        <span className={`wl-dur${runningNow ? " wl-dur--live" : ""}`}>{fmtDur(ms)}</span>
        {runningNow && <button type="button" className="wl-mini" onClick={onStop}>Done</button>}
      </div>
    </div>
  );
}

/* ── Clocking on ──────────────────────────────────────────────── */

function StartBox({ recent, onErr }: { recent: string[]; onErr: (s: string | null) => void }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [at, setAt] = useState(() => toLocalInput(new Date()));
  const [touched, setTouched] = useState(false);
  const [pending, start] = useTransition();
  const box = useRef<HTMLInputElement>(null);

  // While nobody has touched the time, it keeps up with the clock —
  // a page left open since lunch should not start the next job at
  // lunchtime.
  useEffect(() => {
    if (touched) return;
    const t = setInterval(() => setAt(toLocalInput(new Date())), TICK_MS);
    return () => clearInterval(t);
  }, [touched]);

  const go = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onErr(null);
    const when = fromLocalInput(at);
    if (!when) { onErr("That start time does not look right."); return; }
    const fd = new FormData();
    fd.set("title", title);
    fd.set("started_at", when.toISOString());
    start(async () => {
      const r = await startWorkAction(fd);
      if (!r.ok) { onErr(r.error); return; }
      setTitle("");
      setTouched(false);
      setAt(toLocalInput(new Date()));
      router.refresh();
      box.current?.focus();
    });
  };

  return (
    <form className="wl-start" onSubmit={go} autoComplete="off">
      <input
        ref={box}
        className="wl-start-in"
        value={title}
        onChange={(ev) => setTitle(ev.target.value)}
        placeholder="What did you start? — e.g. Jagti jali AutoCAD design"
        aria-label="What you have started working on"
        autoComplete="off"
        data-1p-ignore
        data-lpignore="true"
      />
      <label className="wl-start-at">
        <span>from</span>
        <input
          type="datetime-local"
          value={at}
          onChange={(ev) => { setTouched(true); setAt(ev.target.value); }}
          aria-label="When you started"
        />
      </label>
      <button type="submit" className="wl-btn wl-btn--go wl-nowrap" disabled={pending || !title.trim()}>
        {pending ? "Starting…" : "Start"}
      </button>

      {recent.length > 0 && !title && (
        <div className="wl-again">
          <span>again:</span>
          {recent.slice(0, 4).map((t) => (
            <button key={t} type="button" className="wl-chip" onClick={() => { setTitle(t); box.current?.focus(); }}>
              {t}
            </button>
          ))}
        </div>
      )}
    </form>
  );
}

/* ── Writing one down, or correcting one ──────────────────────── */

function EntrySheet({
  draft, close, done,
}: { draft: Draft; close: () => void; done: () => void }) {
  const [d, setD] = useState<Draft>(draft);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const set = (k: keyof Draft, v: string) => setD((x) => ({ ...x, [k]: v }));

  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErr(null);
    const from = fromLocalInput(d.started_at);
    if (!from) { setErr("That start time does not look right."); return; }
    const to = d.ended_at ? fromLocalInput(d.ended_at) : null;
    if (d.ended_at && !to) { setErr("That finish time does not look right."); return; }
    if (to && to.getTime() < from.getTime()) { setErr("It cannot finish before it started."); return; }

    const fd = new FormData();
    if (d.id) fd.set("id", d.id);
    fd.set("title", d.title);
    fd.set("detail", d.detail);
    fd.set("started_at", from.toISOString());
    if (to) fd.set("ended_at", to.toISOString());

    start(async () => {
      const r = await saveWorkAction(fd);
      if (!r.ok) { setErr(r.error); return; }
      done();
    });
  };

  const drop = () => {
    if (!d.id) return;
    if (!confirm(`Take "${d.title}" out of the register?`)) return;
    const fd = new FormData();
    fd.set("id", d.id);
    start(async () => {
      const r = await deleteWorkAction(fd);
      if (!r.ok) { setErr(r.error); return; }
      done();
    });
  };

  return (
    <div className="wl-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="wl-sheet">
        <h3>{d.id ? "Change this one" : "Write one down"}</h3>
        <p className="wl-lead">
          {d.id
            ? "The times are the point — correct them to what really happened."
            : "For work you did and did not log at the time. Leave the finish empty and it carries on running."}
        </p>

        <form onSubmit={save} autoComplete="off">
          <label className="wl-f">
            <span>What</span>
            <input
              value={d.title}
              onChange={(e) => set("title", e.target.value)}
              placeholder="Jagti jali AutoCAD design"
              required
              autoFocus
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
            />
          </label>

          <div className="wl-f2">
            <label className="wl-f">
              <span>Started</span>
              <input type="datetime-local" value={d.started_at} onChange={(e) => set("started_at", e.target.value)} required />
            </label>
            <label className="wl-f">
              <span>Finished <i>— blank = still on it</i></span>
              <input type="datetime-local" value={d.ended_at} onChange={(e) => set("ended_at", e.target.value)} />
            </label>
          </div>

          <label className="wl-f">
            <span>Anything to add</span>
            <textarea
              value={d.detail}
              onChange={(e) => set("detail", e.target.value)}
              placeholder="Which drawing, who asked, where it got stuck…"
            />
          </label>

          {err && <div className="wl-err">{err}</div>}

          <div className="wl-sheet-foot">
            {d.id && (
              <button type="button" className="wl-btn wl-btn--drop" onClick={drop} disabled={pending}>
                Delete
              </button>
            )}
            <span className="wl-grow" />
            <button type="button" className="wl-btn" onClick={close}>Cancel</button>
            <button type="submit" className="wl-btn wl-btn--go" disabled={pending || !d.title.trim()}>
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
