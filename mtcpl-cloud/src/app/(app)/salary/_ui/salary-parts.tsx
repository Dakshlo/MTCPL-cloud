"use client";

/**
 * The pieces the Employees and Pay salary screens share, so the two read
 * as one place: the styles, the ⋯ menu, the designation rail's row and
 * the "are you sure" box.
 */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { btnGhost, btnPrimary } from "../salary-client";

export function RailItem({ label, n, on, onClick }: { label: string; n: React.ReactNode; on: boolean; onClick: () => void }) {
  return (
    <button type="button" className="sl-rail-item" aria-current={on ? "true" : undefined} onClick={onClick}>
      <span>{label}</span><b>{n}</b>
    </button>
  );
}

/** Asks once, in a sentence, before something that is hard to take back. */
export function Confirm({ title, children, yes, danger, onYes, onClose }: {
  title: string; children: React.ReactNode; yes: string; danger?: boolean; onYes: () => void; onClose: () => void;
}) {
  return (
    <div className="sl-veil" onMouseDown={onClose}>
      <div className="sl-dialog" role="alertdialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        <div>
          <button type="button" onClick={onClose} style={btnGhost}>Cancel</button>
          <button type="button" onClick={onYes} style={danger ? { ...btnPrimary, background: "#b91c1c" } : btnPrimary}>{yes}</button>
        </div>
      </div>
    </div>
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
.sl-people th:nth-child(1) { width: 22%; }
.sl-people th:nth-child(2) { width: 17%; }
.sl-people th:nth-child(3) { width: 12.5%; }
.sl-people th:nth-child(4) { width: 21%; }
.sl-people th:nth-child(5) { width: 11.5%; }
.sl-people th:nth-child(6) { width: 16%; }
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
.sl-pay small { font-weight: 500; }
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
.sl-dialog { width: min(440px, 100%); padding: 22px 24px; border-radius: 14px; background: var(--surface); box-shadow: 0 26px 60px rgba(0,0,0,.35); }
.sl-dialog h2 { margin: 0 0 8px; font-size: 17px; font-weight: 800; }
.sl-dialog p { margin: 0 0 10px; font-size: 13px; line-height: 1.55; color: var(--muted); }
.sl-dialog div { display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px; }

/* ── Pay salary ── */
.sl-ok { color: #15803d; }
.sl-wait { color: #b45309; }
.sl-month { display: inline-flex; align-items: stretch; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); overflow: hidden; }
.sl-month button { width: 40px; border: none; background: none; cursor: pointer; font-size: 19px; font-weight: 700; color: var(--gold-dark); }
.sl-month button:hover { background: var(--border-light); }
.sl-month input { width: 158px; padding: 9px 8px; border: solid var(--border); border-width: 0 1px; background: none; font: inherit; font-size: 13.5px; font-weight: 700; color: var(--text); }
.sl-busy { opacity: .55; pointer-events: none; }
.sl-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 24px; }

.sl-steps { display: flex; gap: 6px; margin: 0 0 14px; padding: 0; list-style: none; }
.sl-steps li { flex: 1; padding-top: 8px; border-top: 3px solid var(--border); font-size: 12.5px; font-weight: 600; color: var(--muted); }
.sl-steps li.done { border-color: var(--gold); color: var(--text); }
.sl-steps li.now { border-color: var(--gold-dark); color: var(--gold-dark); font-weight: 800; }

.sl-next {
  display: flex; align-items: center; flex-wrap: wrap; gap: 10px 18px; margin-bottom: 16px; padding: 14px 18px;
  border: 1px solid var(--gold-border); border-radius: 12px; background: var(--gold-subtle);
}
.sl-next > div { flex: 1 1 320px; font-size: 13px; line-height: 1.5; color: var(--text); }
.sl-next strong { display: block; font-size: 15px; font-weight: 800; }
.sl-next.quiet { border-color: var(--border); background: var(--bg); }
.sl-fill { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
.sl-fix { margin: 6px 0 0; padding: 0; list-style: none; }
.sl-fix a { color: var(--gold-dark); font-weight: 700; }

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
.sl-days:focus { outline: none; border-color: var(--gold-dark); box-shadow: 0 0 0 3px var(--gold-subtle); }
.sl-retry { border: none; background: none; padding: 0; cursor: pointer; font: inherit; font-size: 11.5px; font-weight: 700; color: #b91c1c; text-decoration: underline; }

.sl-sheet { display: flex; flex-direction: column; width: min(640px, 100%); max-height: calc(100vh - 32px); border-radius: 14px; background: var(--surface); box-shadow: 0 26px 60px rgba(0,0,0,.35); overflow: hidden; }
.sl-sheet > header { padding: 18px 22px 14px; border-bottom: 1px solid var(--border); }
.sl-sheet h2 { margin: 0; font-size: 17px; font-weight: 800; }
.sl-sheet > header p { margin: 3px 0 0; font-size: 13px; color: var(--muted); }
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
.sl-form input { display: block; width: 100%; margin-top: 4px; padding: 9px 11px; font: inherit; font-size: 14px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 9px; }
.sl-sum { margin: 16px 0 0; padding: 12px 15px; border-radius: 10px; background: var(--bg); font-size: 13px; }
.sl-sum div { display: flex; justify-content: space-between; gap: 12px; padding: 3px 0; font-variant-numeric: tabular-nums; }
.sl-sum div:last-child { margin-top: 6px; padding-top: 9px; border-top: 1px solid var(--border); font-size: 15px; font-weight: 800; }
@container (max-width: 860px) {
  .sl-row { flex-wrap: wrap; }
  .sl-row-n, .sl-row-amt, .sl-row-state { flex: 0 0 auto; text-align: left; }
}
`}</style>
  );
}
