"use client";

/**
 * The Land register's look.
 *
 * The question this module answers is "where is that paper", so the
 * answer is the loudest thing on every card: a colour down the left
 * edge, repeated as a pill, repeated again in the filter row. Green is
 * ours, amber is a bank's. Nothing else on the card competes with it.
 */
export function LandStyles() {
  return (
    <style>{`
.ld-wrap { --hand: #4f8a3d; --bank: #b8791f; }

/* ── Head ──────────────────────────────────────────────────────── */
.ld-head {
  display: flex; align-items: flex-end; gap: 16px; flex-wrap: wrap;
  margin-bottom: 14px;
}
.ld-title { font-size: 21px; font-weight: 800; letter-spacing: -0.01em; }
.ld-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
.ld-head-right { margin-left: auto; display: flex; gap: 8px; align-items: center; }

.ld-add {
  padding: 9px 16px; border: none; border-radius: 10px;
  background: var(--hand); color: #fff; cursor: pointer;
  font: inherit; font-size: 13px; font-weight: 700;
}
.ld-add:hover { filter: brightness(1.07); }

/* ── The filter IS the navigation ──────────────────────────────── */
.ld-filters { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.ld-fil {
  display: flex; align-items: center; gap: 9px;
  padding: 9px 16px 9px 13px; border: 1.5px solid var(--border);
  border-radius: 999px; background: var(--surface); cursor: pointer;
  font: inherit; font-size: 13px; font-weight: 700; color: var(--text);
  transition: border-color .12s, background .12s;
}
.ld-fil:hover { border-color: var(--muted); }
.ld-fil--on { border-color: currentColor; }
.ld-fil--all.ld-fil--on   { color: var(--text); border-color: var(--text); }
.ld-fil--hand             { color: var(--hand); }
.ld-fil--bank             { color: var(--bank); }
.ld-fil--hand.ld-fil--on  { background: color-mix(in srgb, var(--hand) 10%, transparent); }
.ld-fil--bank.ld-fil--on  { background: color-mix(in srgb, var(--bank) 12%, transparent); }
.ld-fil-n {
  min-width: 22px; padding: 1px 7px; border-radius: 999px;
  background: color-mix(in srgb, currentColor 16%, transparent);
  font-size: 12px; font-weight: 800; text-align: center;
}
.ld-dot { width: 9px; height: 9px; border-radius: 50%; background: currentColor; flex: 0 0 auto; }

.ld-search {
  flex: 1 1 220px; max-width: 340px; padding: 9px 13px;
  border: 1.5px solid var(--border); border-radius: 999px;
  background: var(--surface); color: var(--text);
  /* 16px or iOS zooms the page when the field takes focus. */
  font: inherit; font-size: 16px;
}

/* ── The place tree ────────────────────────────────────────────── */
.ld-body { display: grid; gap: 14px; grid-template-columns: 232px minmax(0, 1fr); align-items: start; }
.ld-board { min-width: 0; }

.ld-tree {
  position: sticky; top: 12px; padding: 10px 8px 12px;
  border: 1px solid var(--border); border-radius: 13px;
  background: var(--surface); max-height: calc(100vh - 120px); overflow: auto;
}
.ld-tree-h {
  padding: 0 6px 8px; font-size: 10.5px; font-weight: 800;
  letter-spacing: 0.09em; text-transform: uppercase; color: var(--muted);
}
.ld-tree-empty { padding: 10px 7px; font-size: 12px; color: var(--muted); line-height: 1.5; }

.ld-node {
  display: flex; align-items: center; gap: 3px; width: 100%;
  padding: 1px 6px 1px 8px; border: none; border-radius: 8px;
  background: none; text-align: left; color: var(--text);
}
.ld-node:hover { background: color-mix(in srgb, var(--hand) 7%, transparent); }
.ld-node--on {
  background: color-mix(in srgb, var(--hand) 14%, transparent);
  box-shadow: inset 2px 0 0 var(--hand);
}
.ld-node--root { margin-bottom: 3px; cursor: pointer; font: inherit; }

.ld-node-arrow {
  flex: 0 0 15px; width: 15px; padding: 0; border: none; background: none;
  cursor: pointer; font: inherit; font-size: 9px; color: var(--muted); line-height: 1;
}
.ld-node-arrow:hover { color: var(--text); }
.ld-node-arrow--leaf { cursor: default; }

.ld-node-label {
  flex: 1 1 auto; min-width: 0; padding: 5px 2px; border: none; background: none;
  cursor: pointer; text-align: left; font: inherit; font-size: 12.5px;
  font-weight: 600; color: inherit;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ld-node--on > .ld-node-label { font-weight: 800; }
.ld-node-n {
  flex: 0 0 auto; padding: 1px 6px; border-radius: 999px;
  background: var(--bg); font-size: 10.5px; font-weight: 700; color: var(--muted);
}

/* The tree is a drawer on a phone; the toggle only exists there. */
.ld-places-toggle { display: none; }

@media (max-width: 860px) {
  .ld-body { grid-template-columns: minmax(0, 1fr); }
  .ld-places-toggle { display: inline-block; }
  .ld-tree { display: none; }
  .ld-tree--open { display: block; position: static; max-height: 46vh; margin-bottom: 4px; }
}

/* ── Where you are standing ────────────────────────────────────── */
.ld-crumbs {
  display: flex; align-items: center; flex-wrap: wrap; gap: 2px;
  margin-bottom: 10px; font-size: 12.5px;
}
.ld-crumbs button {
  padding: 3px 7px; border: none; border-radius: 7px; background: none;
  cursor: pointer; font: inherit; font-size: 12.5px; font-weight: 700; color: var(--text);
}
.ld-crumbs button:hover { background: var(--bg); }
.ld-crumb-sep { color: var(--muted); }
.ld-crumb-x { margin-left: 4px; font-size: 11px !important; color: var(--muted) !important; }

/* ── The board ─────────────────────────────────────────────────── */
.ld-grid {
  display: grid; gap: 12px;
  grid-template-columns: repeat(auto-fill, minmax(258px, 1fr));
}
.ld-card {
  position: relative; display: block; text-align: left;
  padding: 14px 15px 13px 19px; border: 1px solid var(--border);
  border-radius: 14px; background: var(--surface); cursor: pointer;
  font: inherit; color: var(--text); overflow: hidden;
  transition: box-shadow .14s, transform .14s, border-color .14s;
}
.ld-card:hover {
  border-color: color-mix(in srgb, currentColor 25%, var(--border));
  box-shadow: 0 10px 26px rgba(15,23,42,0.10);
  transform: translateY(-1px);
}
/* The custody colour, down the edge — readable from across a desk. */
.ld-card::before {
  content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 5px;
  background: var(--edge);
}
.ld-card--hand { --edge: var(--hand); }
.ld-card--bank { --edge: var(--bank); }

.ld-name { font-size: 15.5px; font-weight: 800; line-height: 1.3; }
.ld-where { margin-top: 3px; font-size: 12px; color: var(--muted); }
.ld-facts { margin-top: 9px; display: flex; gap: 6px; flex-wrap: wrap; }
.ld-fact {
  padding: 3px 9px; border: 1px solid var(--border); border-radius: 7px;
  background: var(--bg); font-size: 11.5px; font-weight: 600; color: var(--muted);
}
.ld-fact b { color: var(--text); font-weight: 800; }

.ld-foot {
  margin-top: 11px; padding-top: 10px; border-top: 1px solid var(--border);
  display: flex; align-items: center; gap: 8px;
}
.ld-pill {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 4px 11px; border-radius: 999px;
  font-size: 11.5px; font-weight: 800; letter-spacing: 0.01em;
}
.ld-pill--hand { color: var(--hand); background: color-mix(in srgb, var(--hand) 13%, transparent); }
.ld-pill--bank { color: var(--bank); background: color-mix(in srgb, var(--bank) 15%, transparent); }
.ld-pledge {
  margin-top: 7px; font-size: 11.5px; line-height: 1.45; color: var(--muted);
}
.ld-pledge b { color: var(--text); font-weight: 700; }

.ld-docs {
  margin-left: auto; display: inline-flex; align-items: center; gap: 5px;
  font-size: 11.5px; font-weight: 700; color: var(--muted);
}
/* No papers attached is the thing you want to notice. */
.ld-docs--none { color: #b91c1c; }

.ld-empty {
  padding: 48px 20px; text-align: center; color: var(--muted);
  border: 1px dashed var(--border); border-radius: 14px; font-size: 13.5px;
}

/* ── Detail page ───────────────────────────────────────────────── */
.ld-back {
  display: inline-flex; align-items: center; gap: 6px; margin-bottom: 10px;
  font-size: 12.5px; font-weight: 700; color: var(--muted); text-decoration: none;
}
.ld-back:hover { color: var(--text); }

.ld-two { display: grid; gap: 14px; grid-template-columns: minmax(0, 360px) minmax(0, 1fr); }
@media (max-width: 860px) { .ld-two { grid-template-columns: minmax(0, 1fr); } }

.ld-panel {
  padding: 15px 16px; border: 1px solid var(--border);
  border-radius: 14px; background: var(--surface);
}
.ld-panel + .ld-panel { margin-top: 12px; }
.ld-panel-h {
  display: flex; align-items: center; gap: 8px; margin-bottom: 11px;
  font-size: 11px; font-weight: 800; letter-spacing: 0.09em;
  text-transform: uppercase; color: var(--muted);
}
.ld-panel-h button { margin-left: auto; }

/* ── The door on the papers ──────────────────────────────────── */

.ld-lock-shut {
  margin-left: auto; border: 1px solid var(--border); background: transparent;
  border-radius: 999px; padding: 3px 10px; cursor: pointer;
  font: inherit; font-size: 10px; letter-spacing: 0.07em; color: var(--muted);
}
.ld-lock-shut:hover { background: var(--bg); color: var(--text); }

.ld-gate {
  display: grid; justify-items: center; gap: 9px;
  padding: 34px 20px 30px; text-align: center;
}
.ld-gate-lock { font-size: 30px; line-height: 1; opacity: 0.85; }
.ld-gate-h { font-size: 15px; font-weight: 750; color: var(--text); }
.ld-gate-sub {
  font-size: 12px; line-height: 1.55; color: var(--muted); max-width: 290px;
}
.ld-gate-in {
  width: 100%; max-width: 230px; margin-top: 3px;
  padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px;
  background: var(--bg); color: var(--text);
  /* 16px or iOS zooms the whole page the moment it gets focus. */
  font: inherit; font-size: 16px; text-align: center; letter-spacing: 0.22em;
}
.ld-gate-in:focus { outline: 2px solid var(--hand); outline-offset: 1px; }

.ld-rows { display: grid; gap: 1px; background: var(--border); border-radius: 9px; overflow: hidden; }
.ld-row {
  display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 10px;
  padding: 8px 11px; background: var(--surface); font-size: 13px;
}
.ld-row dt { color: var(--muted); font-size: 12px; }
.ld-row dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.ld-row dd.ld-blank { color: var(--muted); font-weight: 400; }

/* Custody strip — the one thing you came to this page for. */
.ld-strip {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  padding: 13px 15px; border-radius: 13px; margin-bottom: 12px;
  border: 1.5px solid var(--edge);
  background: color-mix(in srgb, var(--edge) 9%, transparent);
}
.ld-strip--hand { --edge: var(--hand); }
.ld-strip--bank { --edge: var(--bank); }
.ld-strip-main { font-size: 15px; font-weight: 800; color: var(--edge); }
.ld-strip-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
.ld-strip button { margin-left: auto; }

.ld-btn {
  padding: 8px 15px; border: 1.5px solid var(--border); border-radius: 9px;
  background: var(--surface); cursor: pointer;
  font: inherit; font-size: 12.5px; font-weight: 700; color: var(--text);
}
.ld-btn:hover { border-color: var(--muted); }
.ld-btn--go { border-color: transparent; background: var(--hand); color: #fff; }
.ld-btn--go:hover { filter: brightness(1.07); }
.ld-btn--warn { border-color: transparent; background: var(--bank); color: #fff; }
.ld-btn--warn:hover { filter: brightness(1.07); }
.ld-btn--quiet { font-weight: 600; color: var(--muted); }
.ld-btn:disabled { opacity: 0.55; cursor: default; }

/* ── Papers ────────────────────────────────────────────────────── */
.ld-gal { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
.ld-doc {
  position: relative; border: 1px solid var(--border); border-radius: 11px;
  background: var(--bg); overflow: hidden;
}
.ld-doc a { display: block; text-decoration: none; color: inherit; }
.ld-thumb {
  display: flex; align-items: center; justify-content: center;
  height: 112px; background: var(--surface); overflow: hidden;
}
.ld-thumb img { width: 100%; height: 100%; object-fit: cover; }
.ld-thumb span { font-size: 30px; }
.ld-doc-name {
  padding: 7px 9px; font-size: 11.5px; font-weight: 700; line-height: 1.35;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ld-doc-meta { padding: 0 9px 8px; font-size: 10.5px; color: var(--muted); }
.ld-doc-x {
  position: absolute; top: 6px; right: 6px; width: 22px; height: 22px;
  border: none; border-radius: 7px; background: rgba(15,23,42,0.6);
  color: #fff; cursor: pointer; font-size: 13px; line-height: 1;
}
.ld-doc-x:hover { background: #b91c1c; }

/* Pick a kind, then add — on its own line so neither wraps. */
.ld-add-row { display: flex; gap: 8px; margin-bottom: 11px; }
.ld-pick { flex: 1 1 auto; min-width: 0; font-size: 16px; font-weight: 600; }
.ld-nowrap { white-space: nowrap; flex: 0 0 auto; }

.ld-drop {
  margin-top: 11px; padding: 16px; border: 1.5px dashed var(--border);
  border-radius: 11px; text-align: center; font-size: 12.5px; color: var(--muted);
}
.ld-drop--over { border-color: var(--hand); background: color-mix(in srgb, var(--hand) 8%, transparent); }

/* ── History ───────────────────────────────────────────────────── */
.ld-log { display: grid; gap: 0; }
.ld-log-item {
  display: grid; grid-template-columns: 14px minmax(0, 1fr); gap: 11px;
  padding: 0 0 13px; position: relative;
}
.ld-log-item:last-child { padding-bottom: 0; }
.ld-log-dot {
  width: 11px; height: 11px; border-radius: 50%; margin-top: 4px;
  background: var(--d); box-shadow: 0 0 0 3px color-mix(in srgb, var(--d) 18%, transparent);
}
.ld-log-item--hand { --d: var(--hand); }
.ld-log-item--bank { --d: var(--bank); }
/* The line joining one move to the next. */
.ld-log-item:not(:last-child)::before {
  content: ""; position: absolute; left: 5px; top: 18px; bottom: 2px;
  width: 1px; background: var(--border);
}
.ld-log-main { font-size: 13px; font-weight: 700; }
.ld-log-sub { font-size: 11.5px; color: var(--muted); margin-top: 2px; line-height: 1.5; }

/* ── Dialogs ───────────────────────────────────────────────────── */
.ld-modal {
  position: fixed; inset: 0; z-index: 400; display: flex;
  align-items: center; justify-content: center; padding: 18px;
  background: rgba(15,23,42,0.45);
}
.ld-sheet {
  width: min(560px, 100%); max-height: 88vh; overflow: auto;
  padding: 20px; border-radius: 16px; background: var(--surface);
  box-shadow: 0 24px 70px rgba(15,23,42,0.3);
}
.ld-sheet h3 { margin: 0 0 3px; font-size: 17px; font-weight: 800; }
.ld-sheet p.ld-lead { margin: 0 0 15px; font-size: 12.5px; color: var(--muted); line-height: 1.5; }

.ld-form { display: grid; gap: 11px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.ld-f { display: grid; gap: 4px; }
.ld-f--wide { grid-column: 1 / -1; }
.ld-f label { font-size: 11px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; color: var(--muted); }
.ld-f input, .ld-f select, .ld-f textarea {
  width: 100%; padding: 9px 11px; border: 1px solid var(--border);
  border-radius: 9px; background: var(--bg); color: var(--text);
  font: inherit; font-size: 16px;
}
.ld-f textarea { min-height: 72px; resize: vertical; }

.ld-sheet-foot {
  display: flex; gap: 9px; align-items: center;
  margin-top: 17px; padding-top: 14px; border-top: 1px solid var(--border);
}
.ld-sheet-foot .ld-grow { margin-left: auto; }
.ld-err {
  margin-top: 11px; padding: 9px 12px; border-radius: 9px;
  background: rgba(220,38,38,0.1); color: #b91c1c;
  font-size: 12.5px; font-weight: 600;
}
`}</style>
  );
}
