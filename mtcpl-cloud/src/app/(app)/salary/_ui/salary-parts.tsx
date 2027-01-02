"use client";

/**
 * The pieces the Employees and Pay salary screens share, so the two read
 * as one place: the styles, the ⋯ menu, the designation rail's row and
 * the "are you sure" box.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { isRefusal } from "@/lib/toast-tone";
import { useStillBackground } from "@/lib/use-still-background";
import { btnGhost, btnPrimary } from "../salary-client";

export function RailItem({ label, n, on, onClick }: { label: string; n: React.ReactNode; on: boolean; onClick: () => void }) {
  return (
    <button type="button" className="sl-rail-item" aria-current={on ? "true" : undefined} onClick={onClick}>
      <span>{label}</span><b>{n}</b>
    </button>
  );
}

/**
 * Stay where you were after a save: same place in the list, same search,
 * same designation.
 *
 * A save comes back through a redirect, which builds the page afresh and
 * lands at the top: correcting the 80th person of 107 meant finding the
 * 81st again. So it is remembered out here, not in the component, which
 * does not survive. Browser only: both are written by clicks and effects.
 *
 * What is kept is a ROW and how far down the window it was, because the
 * list moves when somebody leaves the "to fix" box above it. Rows carry
 * data-row.
 */
let held: { at: number; y: number; id: string | null; top: number } | null = null;
let seen: { key: string; view: unknown } | null = null;

/** Call `hold()` as a save starts. */
export function hold() {
  const row = [...document.querySelectorAll<HTMLElement>("tr[data-row]")].find((r) => {
    const top = r.getBoundingClientRect().top;
    return top > 100 && top < window.innerHeight;
  });
  held = { at: Date.now(), y: window.scrollY, id: row?.dataset.row ?? null, top: row?.getBoundingClientRect().top ?? 0 };
}
/** What this screen showed when the save began, or when a person was opened
 *  from it. Nothing on an ordinary visit. */
export function keptView<T>(key: string): T | undefined {
  return ((held && Date.now() - held.at < 30_000) || trail?.returning) && seen?.key === key ? (seen.view as T) : undefined;
}
export function useNoteView(key: string, view: unknown) {
  useEffect(() => { seen = { key, view }; });
}
export function useStay(busy: boolean, toast: string | undefined) {
  useLayoutEffect(() => {
    if (busy || !toast || !held) return;
    const was = held;
    held = null;
    if (Date.now() - was.at > 30_000) return;
    // Next scrolls up in this same commit, after this runs; the next frame
    // is after that and still before anything is drawn.
    requestAnimationFrame(() => {
      const row = was.id ? document.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(was.id)}"]`) : null;
      window.scrollTo({ top: row ? window.scrollY + row.getBoundingClientRect().top - was.top : was.y, behavior: "instant" });
    });
  }, [busy, toast]);
}

/**
 * From a list to one person and back.
 *
 * The browser still has the list ready when Back is pressed, and shows it
 * at once. Our own arrow asked the server for the whole list again, every
 * time: a third of a second on this machine, longer on shed wifi. So the
 * arrow goes back in the history when the list is what is behind it, and
 * the list then checks quietly for anything newer.
 *
 * Kept out here because neither page survives the step. Browser only.
 */
let trail: { person: string; name: string; ready: boolean; returning: boolean } | null = null;

/** As somebody is opened. `ready` is false when the list itself is behind
 *  the database (days just typed), so going back must load it. */
export function leaveFor(person: string, name: string, ready = true) {
  trail = { person, name, ready, returning: false };
}
/** Whose page is on its way, to put the name up before it arrives. */
export const openingName = () => trail?.name ?? null;

export function useWayBack(person: string, href: string): () => void {
  const router = useRouter();
  useEffect(() => {
    // The browser's own Back button.
    const mark = () => { if (trail?.person === person) trail.returning = true; };
    window.addEventListener("popstate", mark);
    return () => window.removeEventListener("popstate", mark);
  }, [person]);
  return () => {
    const t = trail?.person === person ? trail : null;
    if (t) t.returning = true;
    if (t?.ready) router.back(); else router.push(href);
  };
}
/** On the lists: shown from memory, then brought up to date. */
export function useFreshOnReturn() {
  const router = useRouter();
  useEffect(() => {
    if (!trail?.returning) return;
    trail = null;
    router.refresh();
  }, [router]);
}

/** Whose box this is. A band that does not scroll away, and the father's
 *  name beside the name: there are two Dinesh Kumars in one unit. */
export function Who({ doing, name, father, facts, children }: { doing: string; name: string; father?: string | null; facts: Array<string | null | undefined>; children?: React.ReactNode }) {
  const rest = facts.filter(Boolean);
  return (
    <header className="sl-who">
      <span>{doing}</span>
      <h2>{name}</h2>
      {(father || rest.length > 0) && <p>{father && <span>Father / husband: <b>{father}</b></span>}{rest.map((f) => <span key={f}>{f}</span>)}</p>}
      {children}
    </header>
  );
}

/**
 * "Not saved: …" stays until it is closed. The pill at the foot of the
 * screen is gone in three seconds, and taking ?toast= out of the address
 * builds the page afresh, so the words are kept out here for that moment.
 */
let refusal = { path: "", text: "", at: 0 };
export function Refusal({ toast }: { toast?: string }) {
  const path = usePathname();
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (toast) refusal = { path, text: isRefusal(toast) ? toast : "", at: Date.now() };
    else if (refusal.path !== path || Date.now() - refusal.at > 8000) return;
    setSaid(refusal.text);
  }, [toast, path]);
  if (!said) return null;
  return <button type="button" className="sl-refusal" role="alert" onClick={() => { refusal.text = ""; setSaid(""); }}>{said}<span>Close</span></button>;
}

/** The dark layer every popup here sits on. Nothing behind it moves. */
export function Veil({ onMouseDown, children }: { onMouseDown?: () => void; children: React.ReactNode }) {
  useStillBackground();
  return <div className="sl-veil" onMouseDown={onMouseDown}>{children}</div>;
}

/** Asks once, in a sentence, before something that is hard to take back. */
export function Confirm({ title, children, yes, no = "Cancel", danger, off, onYes, onClose }: {
  title: string; children: React.ReactNode; yes: string; no?: string; danger?: boolean; off?: boolean; onYes: () => void; onClose: () => void;
}) {
  return (
    <Veil onMouseDown={onClose}>
      <div className="sl-dialog" role="alertdialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        <footer>
          <button type="button" onClick={onClose} style={btnGhost}>{no}</button>
          <button type="button" onClick={onYes} disabled={off} style={{ ...btnPrimary, ...(danger ? { background: "#b91c1c" } : {}), ...(off ? { opacity: 0.45, cursor: "not-allowed" } : {}) }}>{yes}</button>
        </footer>
      </div>
    </Veil>
  );
}

/** The owner opens a batch again, and says what to correct. */
export function SendBack({ label, onYes, onClose }: { label: string; onYes: (note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState("");
  return (
    <Confirm title={`Send ${label} back?`} yes="Send back" onYes={() => onYes(note.trim())} onClose={onClose}>
      <p>The accountant can change it again, and then sends it to you once more. Nothing that was entered is lost.</p>
      <div className="sl-form"><label className="wide">What should be corrected?<input autoFocus maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label></div>
    </Confirm>
  );
}

/**
 * The rarely-used actions, behind one ⋯.
 *
 * Four buttons on each of 76 rows was the loudest thing on the page, and
 * one of them deletes a man. Drawn on <body> at a fixed spot because the
 * table scrolls sideways, and a box that scrolls also clips.
 */
export function RowMenu({ name, items }: { name: string; items: Array<{ label: string; danger?: boolean; run: () => void }> }) {
  const [spot, setSpot] = useState<{ top: number; right: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!spot) return;
    const shut = () => setSpot(null);
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !btn.current?.contains(t)) shut();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { shut(); btn.current?.focus(); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", shut, true);
    window.addEventListener("resize", shut);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", shut, true);
      window.removeEventListener("resize", shut);
    };
  }, [spot]);

  const toggle = () => {
    if (spot) { setSpot(null); return; }
    const r = btn.current!.getBoundingClientRect();
    const tall = items.length * 38 + 12;
    setSpot({
      top: r.bottom + 4 + tall > window.innerHeight ? r.top - 4 - tall : r.bottom + 4,
      right: document.documentElement.clientWidth - r.right,
    });
  };

  return (
    <>
      <button ref={btn} type="button" className="sl-dots" onClick={toggle} aria-haspopup="menu" aria-expanded={!!spot} aria-label={`More for ${name}`}>⋯</button>
      {spot && createPortal(
        <div ref={box} className="sl-menu" role="menu" style={spot}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" className={it.danger ? "sl-bad" : undefined} onClick={() => { setSpot(null); it.run(); }}>{it.label}</button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Enter and the arrow keys walk the column, as in a sheet. With `whole` it
 *  asks the days present of a fixed salary: left empty, it is all of them. */
export function DaysInput({ name, value, max, absent, whole, onSave, onRefuse }: { name: string; value: number | null; max: number; absent: boolean; whole?: number; onSave: (days: number | null) => void; onRefuse: (on: boolean) => void }) {
  const [text, setText] = useState(value == null ? "" : String(value));
  const [bad, setBad] = useState(false);
  const typing = useRef(false);
  useEffect(() => { if (!typing.current) { setText(value == null ? "" : String(value)); setBad(false); } }, [value]);
  const tell = useRef(onRefuse);
  tell.current = onRefuse;
  useEffect(() => { tell.current(bad); return () => tell.current(false); }, [bad]);

  const done = () => {
    typing.current = false;
    const t = text.trim();
    const n = t === "" ? null : Number(t);
    if (n != null && !(n >= 0 && n <= max)) { setBad(true); return; }
    setBad(false);
    if (n !== value) onSave(n);
  };
  const step = (el: HTMLInputElement, by: 1 | -1) => {
    const all = [...(el.closest("table")?.querySelectorAll<HTMLInputElement>("input.sl-days") ?? [])];
    const to = all[all.indexOf(el) + by];
    if (to) to.focus(); else el.blur();
  };
  return (
    <>
      <input
        className={`sl-days${absent ? ` off${value ? " some" : ""}` : whole != null ? (value == null ? " off" : "") : value == null ? " need" : ""}`} inputMode="decimal" autoComplete="off" placeholder={absent ? "0" : whole != null ? String(whole) : undefined}
        aria-label={`Days ${absent ? "absent" : whole != null ? "present" : "worked"} for ${name}`} aria-invalid={bad}
        value={text}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => { typing.current = true; setText(e.target.value); }}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); step(e.currentTarget, 1); }
          if (e.key === "ArrowUp") { e.preventDefault(); step(e.currentTarget, -1); }
        }}
      />
      {bad && <small className="sl-bad">0 to {max} days. Not saved</small>}
    </>
  );
}

/** One accent (gold), red only for something wrong, no icons in rows. */
export function SalaryStyles() {
  return (
    <style>{`
.sl-bad { color: #b91c1c; font-weight: 700; }
.sl-none { color: var(--muted-light); }
.sl-back {
  border: none; background: none; padding: 4px 0; margin: 0 0 8px; cursor: pointer;
  font: inherit; font-size: 13px; font-weight: 700; color: var(--gold-dark);
}
.sl-back:hover { text-decoration: underline; }

.sl-refusal {
  display: flex; justify-content: space-between; align-items: center; gap: 16px; width: 100%; margin: 0 0 16px; padding: 12px 16px; text-align: left; cursor: pointer;
  border: 1.5px solid #dc2626; border-radius: 10px; background: rgba(220,38,38,.07); color: var(--text); font: inherit; font-size: 14px; font-weight: 700;
}
.sl-refusal span { flex: 0 0 auto; font-size: 12.5px; color: var(--muted); text-decoration: underline; }

.sl-bar { display: flex; align-items: center; gap: 12px 16px; flex-wrap: wrap; margin-bottom: 16px; }
.sl-search { position: relative; flex: 1 1 280px; max-width: 420px; }
.sl-search input {
  width: 100%; padding: 10px 34px 10px 13px; font: inherit; font-size: 13.5px;
  color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 9px;
}
.sl-search button {
  position: absolute; right: 5px; top: 50%; transform: translateY(-50%);
  border: none; background: none; cursor: pointer; padding: 6px 8px; color: var(--muted); font-size: 12px;
}
.sl-tabs { display: flex; gap: 2px; padding: 3px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); overflow-x: auto; }
.sl-tab {
  border: none; background: none; cursor: pointer; white-space: nowrap; padding: 8px 14px; border-radius: 7px;
  font: inherit; font-size: 12.5px; font-weight: 700; color: var(--muted);
}
.sl-tab span { font-weight: 600; opacity: .75; margin-left: 3px; }
.sl-tab:hover { color: var(--text); }
.sl-tab[aria-current] { background: var(--surface); color: var(--text); box-shadow: var(--shadow); }
.sl-found { margin: 0 0 10px; font-size: 12.5px; color: var(--muted); }

/* Lists: the units, and a month's batches. One line each. */
.sl-list { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow: hidden; }
.sl-list + .sl-h, .sl-table + .sl-h { margin-top: 24px; }
.sl-h { margin: 0 0 10px; font-size: 13.5px; font-weight: 800; }
.sl-h small { margin-left: 6px; font-size: 12.5px; font-weight: 500; color: var(--muted); }
.sl-row {
  display: flex; align-items: center; gap: 8px 16px; width: 100%; min-height: 58px; padding: 10px 18px;
  border: none; border-bottom: 1px solid var(--border-light); background: none; text-align: left;
  font: inherit; font-size: 13.5px; color: var(--text);
}
.sl-row:last-child { border-bottom: none; }
button.sl-row { cursor: pointer; }
button.sl-row:hover, button.sl-row:focus-visible { background: var(--surface-alt); outline: none; }
.sl-row-name { flex: 1 1 200px; min-width: 0; font-size: 14.5px; font-weight: 700; }
.sl-row-n { flex: 0 0 110px; color: var(--muted); }
.sl-row-amt { flex: 0 0 130px; text-align: right; font-weight: 700; font-variant-numeric: tabular-nums; }
.sl-row-state { flex: 0 1 250px; font-size: 13px; font-weight: 600; color: var(--muted); }
.sl-row-go { color: var(--muted-light); font-size: 17px; }
button.sl-row:hover .sl-row-go { color: var(--gold-dark); }
.sl-num {
  flex: 0 0 auto; width: 34px; height: 34px; display: grid; place-items: center; border-radius: 9px;
  background: var(--gold-subtle); color: var(--gold-dark); font-size: 16px; font-weight: 800;
}

/* One unit. The container is only this box, never the page: a container
   is what position:fixed measures from, and the dialogs must not. */
.sl-wrap { container-type: inline-size; }
/* The shell's overflow-x:hidden quietly makes it a scroll box, and a
   sticky child then sticks to a box that never scrolls. clip hides the
   same overflow without that. Only on pages that have the rail. */
.main-shell:has(.sl-split) { overflow-x: clip; min-width: 0; }
.sl-split { display: grid; grid-template-columns: 212px minmax(0, 1fr); gap: 18px; align-items: start; }
.sl-rail {
  position: sticky; top: 74px; max-height: calc(100vh - 92px); overflow-y: auto;
  padding: 6px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface);
}
.sl-rail-head { padding: 8px 10px 6px; font-size: 11.5px; font-weight: 700; color: var(--muted); }
.sl-rail-item {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%;
  padding: 9px 10px; border: none; border-radius: 8px; background: none; cursor: pointer; text-align: left;
  font: inherit; font-size: 12.5px; font-weight: 600; color: var(--text);
}
.sl-rail-item b { font-weight: 700; color: var(--muted); font-variant-numeric: tabular-nums; }
.sl-rail-item:hover { background: var(--bg); }
.sl-rail-item[aria-current] { background: var(--gold-subtle); font-weight: 800; }
.sl-rail-item[aria-current] b { color: var(--gold-dark); }
/* A 1280 laptop: a slimmer rail, so "To pay" is on screen without scrolling. */
@container (max-width: 1014px) { .sl-split { grid-template-columns: 172px minmax(0, 1fr); gap: 14px; } }
@container (max-width: 860px) {
  .sl-split { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .sl-rail { position: static; max-height: none; display: flex; gap: 4px; overflow-x: auto; scrollbar-width: thin; }
  .sl-rail-head { display: none; }
  .sl-rail-item { width: auto; flex: 0 0 auto; white-space: nowrap; }
}

.sl-table { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow-x: auto; }
/* With room for every column the head stays put under the top bar. The
   widths are rail + gap + that table's own min-width: any narrower and the
   table must be able to scroll sideways, which a stuck head rules out. */
@container (min-width: 890px) {
  .sl-split .sl-people { overflow: clip; }
  .sl-split .sl-people th { position: sticky; top: 58px; z-index: 2; }
}
@container (min-width: 912px) {
  .sl-split .sl-paytable { overflow: clip; }
  .sl-split .sl-paytable th { position: sticky; top: 58px; z-index: 2; }
}
/* Fixed widths: with automatic ones every column shifted sideways each
   time another designation was picked. */
.sl-table table { width: 100%; min-width: 700px; border-collapse: collapse; table-layout: fixed; }
.sl-people th:nth-child(1) { width: 25%; }
.sl-people th:nth-child(2) { width: 19%; }
.sl-people th:nth-child(3) { width: 14%; }
.sl-people th:nth-child(4) { width: 23%; }
.sl-people th:nth-child(5) { width: 12%; }
.sl-people th:nth-child(6) { width: 7%; }
.sl-table th {
  padding: 11px 14px; text-align: left; white-space: nowrap; background: var(--bg);
  font-size: 11.5px; font-weight: 700; color: var(--muted); border-bottom: 1px solid var(--border);
}
.sl-table td { padding: 11px 14px; font-size: 13px; vertical-align: top; overflow-wrap: break-word; border-bottom: 1px solid var(--border-light); }
.sl-table tbody tr:last-child td { border-bottom: none; }
.sl-table tbody tr:not(.sl-cap):hover td { background: var(--surface-alt); }
.sl-table small { display: block; margin-top: 2px; font-size: 11.5px; color: var(--muted); }
.sl-table small.sl-bad { color: #b91c1c; }
.sl-cap td { padding: 9px 14px !important; background: var(--bg); font-size: 12px !important; font-weight: 800; }
.sl-cap span { font-weight: 600; color: var(--muted); margin-left: 4px; }
.sl-name { font-weight: 700; }
.sl-father { font-weight: 600; }
.sl-pay { white-space: nowrap; font-weight: 700; font-variant-numeric: tabular-nums; }
.sl-pay small { font-weight: 500; white-space: normal; }
.sl-ac { font-variant-numeric: tabular-nums; }
.sl-tag {
  display: inline-block; margin: 0 5px 4px 0; padding: 2px 7px; border: 1px solid var(--border); border-radius: 6px;
  font-style: normal; font-size: 11px; font-weight: 600; color: var(--muted); white-space: nowrap;
}
.sl-name .sl-tag { margin: 0 0 0 7px; }
.sl-off td:not(.sl-acts) { opacity: .55; }
.sl-acts { text-align: right; white-space: nowrap; }
.sl-dots {
  margin-left: 6px; width: 34px; height: 32px; border: 1px solid transparent; border-radius: 8px; background: none;
  cursor: pointer; font-size: 17px; line-height: 1; color: var(--muted); vertical-align: middle;
}
.sl-dots:hover, .sl-dots[aria-expanded="true"] { background: var(--bg); border-color: var(--border); color: var(--text); }
.sl-menu {
  position: fixed; z-index: 3000; min-width: 170px; padding: 6px; border: 1px solid var(--border);
  border-radius: 11px; background: var(--surface); box-shadow: var(--shadow-lg);
}
.sl-menu button {
  display: block; width: 100%; height: 38px; padding: 0 11px; border: none; border-radius: 7px; background: none;
  text-align: left; cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; color: var(--text);
}
.sl-menu button.sl-bad { color: #b91c1c; }
.sl-menu button:hover, .sl-menu button:focus-visible { background: var(--bg); }

.sl-veil { position: fixed; inset: 0; z-index: 4000; display: grid; place-items: center; padding: 16px; background: rgba(15,23,42,.55); }
.sl-dialog { width: min(440px, 100%); max-height: calc(100vh - 32px); overflow-y: auto; padding: 22px 24px; border-radius: 14px; background: var(--surface); box-shadow: 0 26px 60px rgba(0,0,0,.35); }
.sl-dialog h2 { margin: 0 0 8px; font-size: 17px; font-weight: 800; }
.sl-dialog p { margin: 0 0 10px; font-size: 13px; line-height: 1.55; color: var(--muted); }
.sl-dialog footer { display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px; }
.sl-dialog .sl-either { grid-template-columns: 1fr; margin-top: 4px; }
.sl-sure { display: flex; align-items: flex-start; gap: 11px; margin: 14px 0 0; padding: 12px 13px; border: 1.5px solid #dc2626; border-radius: 10px; font-size: 13px; line-height: 1.5; color: var(--text); cursor: pointer; }
.sl-sure input { flex: 0 0 auto; width: 19px; height: 19px; margin: 1px 0 0; accent-color: #b91c1c; }
.sl-sure b { display: block; font-weight: 700; }

/* ── Pay salary ── */
.sl-ok { color: #15803d; }
.sl-wait, .sl-pay small.sl-wait { color: #b45309; }
[data-theme="dark"] .sl-wait, [data-theme="dark"] .sl-pay small.sl-wait { color: #f0a04b; }
.sl-month { display: inline-flex; align-items: stretch; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); overflow: hidden; }
.sl-month button { width: 40px; border: none; background: none; cursor: pointer; font-size: 19px; font-weight: 700; color: var(--gold-dark); }
.sl-month button:hover { background: var(--border-light); }
.sl-month input { width: 158px; padding: 9px 8px; border: solid var(--border); border-width: 0 1px; background: none; font: inherit; font-size: 13.5px; font-weight: 700; color: var(--text); }
.sl-busy { opacity: .55; pointer-events: none; }
.sl-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 24px; }

/* Where the batch is, and under it the one thing to do: one box. */
.sl-flow { margin: 0 0 16px; border: 1px solid var(--gold-border); border-radius: 14px; background: var(--surface); overflow: hidden; }
.sl-steps { display: flex; margin: 0; padding: 16px 20px 15px; list-style: none; }
.sl-steps li { position: relative; flex: 1 1 0; min-width: 0; padding-right: 14px; font-size: 13.5px; font-weight: 700; color: var(--muted); }
.sl-steps li:not(:last-child)::before { content: ""; position: absolute; left: 38px; right: 8px; top: 14px; height: 3px; border-radius: 2px; background: var(--border); }
.sl-steps li.done:not(:last-child)::before { background: #15803d; }
.sl-steps i {
  display: grid; place-items: center; width: 31px; height: 31px; margin-bottom: 8px; border: 2px solid var(--border); border-radius: 50%;
  background: var(--surface); font-style: normal; font-size: 14px; font-weight: 800;
}
.sl-steps small { display: block; margin-top: 1px; font-size: 12px; font-weight: 500; color: var(--muted); }
.sl-steps li.done { color: var(--text); }
.sl-steps li.done i { border-color: #15803d; background: #15803d; color: #fff; }
.sl-steps li.now { color: var(--text); font-weight: 800; }
.sl-steps li.now i { border-color: var(--gold-dark); background: var(--gold-dark); color: #fff; box-shadow: 0 0 0 4px var(--gold-subtle); }
.sl-steps li.now small { font-weight: 700; color: var(--gold-dark); }

.sl-next { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; padding: 15px 20px; border-top: 1px solid var(--gold-border); background: var(--gold-subtle); }
.sl-next > div { flex: 1 1 320px; font-size: 13px; line-height: 1.5; color: var(--text); }
.sl-next > span { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.sl-next strong { display: block; font-size: 15.5px; font-weight: 800; }
.sl-next.quiet { border-color: var(--border); background: var(--bg); }
/* With the owner. Solid, because nothing below it can be changed. */
.sl-next.held { padding: 19px 20px 20px; border-top: none; background: var(--gold-dark); }
.sl-next.held > div { font-size: 13.5px; color: #fff; }
.sl-next.held strong { font-size: 20px; letter-spacing: -.01em; }
.sl-back-note { margin: 0 0 14px; padding: 12px 16px; border: 1.5px solid #dc2626; border-radius: 10px; background: rgba(220,38,38,.07); font-size: 14px; }
.sl-back-note b { display: block; font-weight: 800; }
/* The figures once more, before they are sent or approved. */
.sl-dialog .sl-total { margin: 0 0 2px; color: var(--text); font-size: 34px; font-weight: 800; letter-spacing: -.02em; line-height: 1.15; font-variant-numeric: tabular-nums; }
.sl-look { margin: 14px 0 0; padding: 11px 14px; border: 1px solid var(--gold-border); border-radius: 10px; background: var(--gold-subtle); font-size: 13px; line-height: 1.5; }
.sl-look b { display: block; font-weight: 800; }
.sl-look ul { margin: 2px 0 0; padding-left: 17px; }
.sl-fix { margin: 6px 0 0; padding: 0; list-style: none; }
.sl-fix li { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) minmax(104px, auto); align-items: center; gap: 4px 16px; padding: 7px 0; border-top: 1px solid var(--gold-border); }
.sl-fix li:first-child { border-top: none; }
.sl-fix b { font-weight: 700; }
.sl-fix small { margin-left: 7px; font-size: 12px; color: var(--muted); }

.sl-paytable table { min-width: 724px; }
.sl-paytable th:nth-child(1) { width: 22%; }
.sl-paytable th:nth-child(2) { width: 11%; }
.sl-paytable th:nth-child(3) { width: 10%; }
.sl-paytable th:nth-child(4) { width: 11%; }
.sl-paytable th:nth-child(5) { width: 8%; }
.sl-paytable th:nth-child(6) { width: 6.5%; }
.sl-paytable th:nth-child(7) { width: 11.5%; }
.sl-paytable th:nth-child(8) { width: 10.5%; }
.sl-paytable th:nth-child(9) { width: 9.5%; }
.sl-paytable th, .sl-paytable td { padding-left: 7px; padding-right: 7px; }
.sl-paytable th:first-child, .sl-paytable td:first-child { padding-left: 14px; }
.sl-paytable .r { text-align: right; font-variant-numeric: tabular-nums; }
.sl-paytable td.net { font-weight: 800; }
.sl-paytable tfoot td { background: var(--bg); font-weight: 800; border-bottom: none; }
.sl-days {
  width: 64px; padding: 7px 4px; text-align: center; font: inherit; font-size: 14px; font-weight: 700;
  font-variant-numeric: tabular-nums; color: var(--text); background: var(--surface);
  border: 1.5px solid var(--border); border-radius: 8px;
}
.sl-days.need { border-color: #d97706; background: rgba(217,119,6,.07); }
/* A fixed salary's box is for days ABSENT, the opposite number, so it must
   not look like the one above it. */
.sl-days.off { border-style: dashed; background: none; }
.sl-days.off.some { border: 1.5px solid #dc2626; color: #b91c1c; background: rgba(220,38,38,.06); }
[data-theme="dark"] .sl-days.off.some { color: #f87171; }
.sl-days:focus { outline: none; border-color: var(--gold-dark); box-shadow: 0 0 0 3px var(--gold-subtle); }
/* Somebody's advance, said beside their name and pressed to cut it. */
.sl-adv {
  display: inline-block; margin: 5px 0 1px; padding: 4px 9px; border: 1px solid var(--gold-border); border-radius: 7px;
  background: var(--gold-subtle); color: var(--gold-dark); cursor: pointer; text-align: left;
  font: inherit; font-size: 11.5px; font-weight: 700; line-height: 1.35;
}
.sl-adv:hover { border-color: var(--gold-dark); }
.sl-advs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin: -4px 0 14px; font-size: 13px; font-weight: 600; }
.sl-advs .sl-adv { margin: 0; font-size: 12.5px; }
.sl-quick { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 0; }
.sl-quick button { padding: 8px 13px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); cursor: pointer; font: inherit; font-size: 13px; font-weight: 700; color: var(--text); }
.sl-quick button[aria-pressed="true"] { border-color: var(--gold-dark); background: var(--gold-subtle); color: var(--gold-dark); }
.sl-big { font-size: 22px !important; font-weight: 800; }
/* One name in a list to choose from. */
.sl-payee { display: block; width: 100%; padding: 10px 12px; border: none; border-bottom: 1px solid var(--border-light); background: none; cursor: pointer; text-align: left; font: inherit; font-size: 14px; color: var(--text); }
.sl-payee:hover, .sl-payee:focus-visible { background: var(--gold-subtle); outline: none; }
.sl-payee small { display: block; margin-top: 1px; font-size: 12px; color: var(--muted); }
.sl-open { color: inherit; text-decoration: none; }
.sl-open:hover, tr:hover .sl-open { color: var(--gold-dark); text-decoration: underline; text-underline-offset: 3px; }
.sl-people tbody tr[data-row] { cursor: pointer; }
.sl-retry { border: none; background: none; padding: 0; cursor: pointer; font: inherit; font-size: 11.5px; font-weight: 700; color: #b91c1c; text-decoration: underline; }

.sl-sheet { display: flex; flex-direction: column; width: min(640px, 100%); max-height: calc(100vh - 32px); border-radius: 14px; background: var(--surface); box-shadow: 0 26px 60px rgba(0,0,0,.35); overflow: hidden; }
.sl-sheet > header { padding: 18px 22px 14px; border-bottom: 1px solid var(--border); }
.sl-sheet h2 { margin: 0; font-size: 17px; font-weight: 800; }
.sl-sheet > header p { margin: 3px 0 0; font-size: 13px; color: var(--muted); }
/* Dark on purpose: nothing else on these pages is, so whose box this is
   is the first thing read. */
.sl-sheet > header.sl-who { padding: 16px 24px 17px; border-bottom: none; background: var(--text); color: var(--surface); }
.sl-who > span { font-size: 12.5px; font-weight: 600; opacity: .8; }
.sl-sheet > .sl-who h2 { margin: 2px 0 0; font-size: 25px; line-height: 1.2; letter-spacing: -.01em; overflow-wrap: anywhere; }
.sl-sheet > .sl-who p { display: flex; flex-wrap: wrap; gap: 3px 18px; margin: 6px 0 0; font-size: 14px; color: inherit; }
.sl-who button { margin: 8px 0 0; padding: 0; border: none; background: none; cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; color: inherit; text-decoration: underline; text-underline-offset: 3px; }
.sl-parts section { padding: 18px 0 20px; border-top: 1px solid var(--border-light); }
.sl-parts section:first-child { padding-top: 4px; border-top: none; }
.sl-parts section.need { margin-bottom: 14px; padding: 15px 17px 18px; border: 1px solid var(--gold-border); border-radius: 12px; background: var(--gold-subtle); }
.sl-parts section.need + section:not(.need) { border-top: none; padding-top: 6px; }
.sl-parts h3 { margin: 0 0 11px; font-size: 14.5px; font-weight: 800; }
.sl-parts section > p { margin: 11px 0 0; font-size: 12.5px; color: var(--muted); }
.sl-parts small { display: block; margin-top: 4px; font-size: 11.5px; font-weight: 500; }
.sl-either { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.sl-either button { padding: 10px 13px; border: 1.5px solid var(--border); border-radius: 10px; background: var(--surface); text-align: left; cursor: pointer; font: inherit; font-size: 12.5px; color: var(--muted); }
.sl-either b { display: block; font-size: 14px; font-weight: 700; color: var(--text); }
.sl-either [aria-checked="true"] { border-color: var(--gold-dark); background: var(--gold-subtle); }
.sl-either [aria-checked="true"] b { color: var(--gold-dark); }
/* PF, ESI, TDS. The one green thing on the form: on has to be seen. */
.sl-cut { border: 1.5px solid var(--border); border-radius: 12px; background: var(--bg); overflow: hidden; }
.sl-cut + .sl-cut { margin-top: 10px; }
.sl-cut > button {
  display: flex; align-items: center; gap: 13px; width: 100%; min-height: 54px; padding: 9px 16px;
  border: none; background: none; cursor: pointer; text-align: left; font: inherit; color: var(--muted);
}
.sl-cut > button:focus-visible { outline: 3px solid var(--gold); outline-offset: -3px; }
.sl-cut i { flex: 0 0 auto; position: relative; width: 48px; height: 27px; border-radius: 99px; background: var(--muted-light); transition: background .15s; }
.sl-cut i::after { content: ""; position: absolute; top: 3px; left: 3px; width: 21px; height: 21px; border-radius: 50%; background: #fff; transition: transform .15s; }
.sl-cut b { min-width: 40px; font-size: 17px; font-weight: 800; }
.sl-cut span { font-size: 13px; font-weight: 600; }
.sl-cut.on { border-color: #15803d; background: rgba(22,163,74,.09); }
.sl-cut.on i { background: #15803d; }
.sl-cut.on i::after { transform: translateX(21px); }
.sl-cut.on b { color: var(--text); }
.sl-cut.on span { color: #15803d; font-weight: 800; }
[data-theme="dark"] .sl-cut.on span { color: #4ade80; }
.sl-cut .sl-form { padding: 2px 16px 15px; }
.sl-sheet-body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 22px; }
.sl-sheet > footer { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 14px 22px; border-top: 1px solid var(--border); background: var(--bg); }
.sl-sheet > footer > :first-child { margin-right: auto; }
.sl-pick { display: flex; align-items: center; gap: 11px; min-height: 44px; padding: 5px 0; font-size: 13.5px; }
.sl-pick label { display: flex; align-items: center; gap: 11px; flex: 1; min-width: 0; cursor: pointer; }
.sl-pick input { width: 18px; height: 18px; accent-color: var(--gold-dark); flex: 0 0 auto; }
.sl-pick small { display: block; font-size: 11.5px; color: var(--muted); }
.sl-pick em { font-style: normal; font-size: 12.5px; color: var(--muted); white-space: nowrap; }
.sl-pick button { border: none; background: none; cursor: pointer; padding: 8px 0 8px 10px; font: inherit; font-size: 12.5px; font-weight: 700; color: var(--gold-dark); white-space: nowrap; }
.sl-unit { border-bottom: 1px solid var(--border-light); }
.sl-unit:last-child { border-bottom: none; }
.sl-unit > .sl-pick { font-weight: 700; }
.sl-unit-in { padding: 0 0 10px 29px; }
.sl-unit-in .job { font-weight: 700; font-size: 12.5px; }
.sl-unit-in .one { padding-left: 29px; min-height: 40px; }

.sl-form { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 14px; }
.sl-form label { display: block; font-size: 12.5px; font-weight: 600; color: var(--muted); }
.sl-form .wide { grid-column: 1 / -1; }
.sl-form input, .sl-form select { display: block; width: 100%; margin-top: 4px; padding: 9px 11px; font: inherit; font-size: 14px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 9px; }
.sl-form input:focus, .sl-form select:focus { outline: none; border-color: var(--gold-dark); box-shadow: 0 0 0 3px var(--gold-subtle); }
.sl-form input:disabled { opacity: .55; }
.sl-form input.caps { text-transform: uppercase; }
/* Marked only while it is still empty. */
.sl-form input.need { background: var(--surface); }
.sl-form input.need:placeholder-shown { border: 2px solid #d97706; }
.sl-sum { margin: 16px 0 0; padding: 12px 15px; border-radius: 10px; background: var(--bg); font-size: 13px; }
.sl-sum div { display: flex; justify-content: space-between; gap: 12px; padding: 3px 0; font-variant-numeric: tabular-nums; }
.sl-sum div:last-child { margin-top: 6px; padding-top: 9px; border-top: 1px solid var(--border); font-size: 15px; font-weight: 800; }
@media (max-width: 760px) {
  .sl-steps { padding: 13px 14px 12px; }
  .sl-steps li { padding-right: 8px; font-size: 12.5px; }
}
@container (max-width: 860px) {
  .sl-row { flex-wrap: wrap; }
  .sl-row-n, .sl-row-amt, .sl-row-state { flex: 0 0 auto; text-align: left; }
}
/* A phone held sideways: the name stays, the band gets out of the way. */
@media (max-height: 480px) {
  .sl-veil { padding: 6px; }
  .sl-sheet { max-height: calc(100vh - 12px); }
  .sl-sheet > header.sl-who { padding: 8px 20px 9px; }
  .sl-sheet > .sl-who h2 { margin: 0; font-size: 20px; }
  .sl-sheet > .sl-who p { margin-top: 1px; font-size: 13px; }
  .sl-who > span { display: none; }
  .sl-sheet > footer { padding: 7px 20px; }
}
@media (max-width: 640px) {
  .sl-parts .sl-form { grid-template-columns: minmax(0, 1fr); }
  .sl-fix li { grid-template-columns: minmax(0, 1fr) auto; }
  .sl-fix li > :nth-child(2) { grid-row: 2; }
  .sl-fix li > button { grid-row: 1 / span 2; grid-column: 2; }
}
`}</style>
  );
}
