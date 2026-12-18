"use client";

/**
 * The notebook's look.
 *
 * Paper, not dashboard. Every other screen in this app is a dense
 * table doing a job; this one is the only place somebody sits and
 * writes, so it gets the opposite treatment — a wide quiet column,
 * air between the lines, and almost no chrome. It still reads from
 * the app's own tokens, so dark mode and the house colours come free.
 */
export function NotesStyles() {
  return (
    <style>{`
.nb {
  display: grid;
  grid-template-columns: 268px minmax(0, 1fr);
  /* The topbar's height is the app's, not ours — fill what is left so
     only the two inner columns ever scroll. */
  height: calc(100dvh - var(--topbar-h, 56px));
  background: var(--surface);
  overflow: hidden;
}

/* ── The tree ──────────────────────────────────────────────────── */
.nb-side {
  display: flex; flex-direction: column; min-height: 0;
  border-right: 1px solid var(--border);
  background: var(--bg);
}
.nb-side-head {
  display: flex; align-items: center; justify-content: space-between;
  gap: 8px; padding: 14px 14px 10px;
}
.nb-brand { font-size: 14px; font-weight: 800; letter-spacing: -0.2px; color: var(--text); }
.nb-private {
  font-size: 9.5px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
  padding: 3px 7px; border-radius: 999px;
  color: var(--muted); background: color-mix(in srgb, var(--muted) 12%, transparent);
}

.nb-search {
  display: flex; align-items: center; gap: 7px; margin: 0 12px 10px;
  padding: 7px 10px; border: 1px solid var(--border); border-radius: 9px;
  background: var(--surface); font-size: 12.5px;
}
.nb-search input {
  flex: 1; min-width: 0; border: none; outline: none; background: none;
  font: inherit; font-size: 13px; color: var(--text);
}
.nb-search button {
  border: none; background: none; cursor: pointer; color: var(--muted);
  font-size: 15px; line-height: 1; padding: 0 2px;
}

.nb-tree { flex: 1; min-height: 0; overflow-y: auto; padding: 0 8px 12px; }
.nb-empty-side {
  padding: 18px 10px; font-size: 12.5px; line-height: 1.7;
  color: var(--muted); text-align: center;
}

.nb-item {
  display: flex; align-items: center; gap: 2px; padding-right: 4px;
  border-radius: 7px; margin-bottom: 1px;
}
.nb-item:hover { background: color-mix(in srgb, var(--gold) 11%, transparent); }
.nb-item--on   { background: color-mix(in srgb, var(--gold) 18%, transparent); }
.nb-twist {
  flex: 0 0 auto; width: 16px; height: 22px; border: none; background: none;
  cursor: pointer; color: var(--muted); font-size: 10px; line-height: 1; padding: 0;
}
.nb-twist--leaf { opacity: 0.3; cursor: default; }
.nb-item-face {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px;
  border: none; background: none; cursor: pointer; text-align: left;
  padding: 5px 2px; font: inherit; font-size: 13px; color: var(--text);
}
.nb-item--on .nb-item-face { font-weight: 700; }
.nb-item-ico { flex: 0 0 auto; font-size: 13px; line-height: 1; }
.nb-item-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* The row's own buttons stay hidden until the row is under the mouse:
   a tree with two buttons on every line reads as a control panel. */
.nb-item-add, .nb-item-del {
  flex: 0 0 auto; width: 20px; height: 20px; border: none; background: none;
  border-radius: 5px; cursor: pointer; color: var(--muted);
  font-size: 14px; line-height: 1; padding: 0; opacity: 0;
  transition: opacity .12s ease, background .12s ease, color .12s ease;
}
.nb-item:hover .nb-item-add, .nb-item:hover .nb-item-del,
.nb-item-add:focus-visible, .nb-item-del:focus-visible { opacity: 1; }
.nb-item-add:hover { background: color-mix(in srgb, var(--gold) 28%, transparent); color: var(--text); }
.nb-item-del:hover { background: rgba(220,38,38,0.16); color: #b91c1c; }

.nb-new {
  margin: 0 12px 14px; padding: 10px; border: 1px dashed var(--border);
  border-radius: 9px; background: none; cursor: pointer;
  font: inherit; font-size: 12.5px; font-weight: 700; color: var(--muted);
  transition: border-color .12s ease, color .12s ease, background .12s ease;
}
.nb-new:hover:not(:disabled) {
  border-color: var(--gold); color: var(--text);
  background: color-mix(in srgb, var(--gold) 9%, transparent);
}
.nb-new:disabled { opacity: 0.5; cursor: default; }

/* ── The page ──────────────────────────────────────────────────── */
.nb-main { min-width: 0; min-height: 0; overflow-y: auto; position: relative; }
.nb-err {
  position: sticky; top: 0; z-index: 5;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  margin: 10px 24px; padding: 10px 14px; border-radius: 10px;
  background: rgba(220,38,38,0.1); border: 1px solid rgba(220,38,38,0.3);
  color: #b91c1c; font-size: 12.5px; font-weight: 600;
}
.nb-err button { border: none; background: none; cursor: pointer; color: inherit; font-size: 16px; }

.nb-page { max-width: 760px; margin: 0 auto; padding: 18px 28px 44vh; }
/* That deep bottom padding is on purpose: it lets the last line of a
   long page sit in the middle of the screen instead of on the very
   bottom edge, which is where writing actually happens. */

.nb-bar {
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; min-height: 26px; margin-bottom: 20px;
}
.nb-crumbs { display: flex; align-items: center; flex-wrap: wrap; min-width: 0; }
.nb-crumb {
  border: none; background: none; cursor: pointer; padding: 2px 4px;
  border-radius: 5px; font: inherit; font-size: 11.5px; font-weight: 600; color: var(--muted);
}
.nb-crumb:hover { background: color-mix(in srgb, var(--gold) 14%, transparent); color: var(--text); }
.nb-crumb-sep { color: var(--border); font-size: 11px; padding: 0 1px; }

.nb-save {
  flex: 0 0 auto; min-width: 58px; text-align: right;
  font-size: 10.5px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase;
  transition: color .2s ease;
}
.nb-save--dirty  { color: var(--muted); }
.nb-save--saving { color: var(--muted); }
.nb-save--ok     { color: #15803d; }
.nb-save--bad    { color: #b91c1c; }

.nb-head { display: flex; align-items: flex-start; gap: 10px; margin-bottom: 10px; }
.nb-icon-wrap { position: relative; flex: 0 0 auto; }
.nb-icon {
  width: 46px; height: 46px; border: none; border-radius: 10px; background: none;
  cursor: pointer; font-size: 34px; line-height: 1; padding: 0;
}
.nb-icon:hover { background: color-mix(in srgb, var(--gold) 14%, transparent); }
.nb-icons {
  position: absolute; top: 52px; left: 0; z-index: 20; width: 232px;
  display: flex; flex-wrap: wrap; gap: 2px; padding: 8px;
  background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
  box-shadow: 0 14px 40px rgba(15,23,42,0.16);
}
.nb-icons button {
  width: 32px; height: 32px; border: none; border-radius: 7px; background: none;
  cursor: pointer; font-size: 19px; line-height: 1; padding: 0;
}
.nb-icons button:hover { background: color-mix(in srgb, var(--gold) 20%, transparent); }
.nb-icons-clear {
  width: 100% !important; height: 28px !important; margin-top: 4px;
  font: inherit !important; font-size: 11.5px !important; font-weight: 700 !important;
  color: var(--muted); border-top: 1px solid var(--border) !important; border-radius: 0 !important;
}

.nb-title {
  flex: 1; min-width: 0; border: none; outline: none; background: none;
  font: inherit; font-size: 38px; font-weight: 800; letter-spacing: -0.9px;
  line-height: 1.2; color: var(--text); padding: 3px 0;
}
.nb-title::placeholder { color: color-mix(in srgb, var(--muted) 45%, transparent); }

/* ── Blocks ────────────────────────────────────────────────────── */
.nb-doc { font-size: 16px; line-height: 1.68; color: var(--text); }
.nb-row { position: relative; display: flex; align-items: flex-start; gap: 7px; }
.nb-line {
  flex: 1; min-width: 0; outline: none; padding: 3px 2px;
  white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word;
}
/* The placeholder only shows on the line the caret is in, so an empty
   page shows one grey prompt instead of a column of them. */
.nb-line:empty::before {
  content: attr(data-placeholder);
  color: color-mix(in srgb, var(--muted) 55%, transparent);
  pointer-events: none;
}
.nb-line:empty:not(:focus)::before { opacity: 0; }
.nb-row:first-child .nb-line:empty::before { opacity: 1; }

.nb-line--h1 { font-size: 27px; font-weight: 800; letter-spacing: -0.5px; line-height: 1.3; margin-top: 18px; }
.nb-line--h2 { font-size: 21px; font-weight: 800; letter-spacing: -0.3px; line-height: 1.35; margin-top: 14px; }
.nb-line--h3 { font-size: 17px; font-weight: 800; line-height: 1.4; margin-top: 10px; }
.nb-row--quote { padding-left: 2px; }
.nb-line--quote {
  border-left: 3px solid var(--gold); padding-left: 12px;
  color: var(--muted); font-style: italic;
}
.nb-line--done { color: var(--muted); text-decoration: line-through; }

.nb-marker {
  flex: 0 0 auto; width: 18px; text-align: center; padding-top: 3px;
  color: var(--muted); font-size: 15px; line-height: 1.68; user-select: none;
}
.nb-marker--num { font-size: 13.5px; font-weight: 700; font-variant-numeric: tabular-nums; }

.nb-check {
  flex: 0 0 auto; width: 17px; height: 17px; margin-top: 6px;
  border: 1.5px solid color-mix(in srgb, var(--muted) 60%, transparent);
  border-radius: 4px; background: var(--surface); cursor: pointer;
  font-size: 11px; font-weight: 900; line-height: 1; color: #fff; padding: 0;
  display: flex; align-items: center; justify-content: center;
  transition: background .12s ease, border-color .12s ease, transform .1s ease;
}
.nb-check:hover { border-color: var(--gold); }
.nb-check:active { transform: scale(0.88); }
.nb-check--on { background: #15803d; border-color: #15803d; }

.nb-row--divider { align-items: center; padding: 8px 0; }
.nb-hr { flex: 1; border: none; border-top: 1px solid var(--border); margin: 0; }
.nb-del {
  position: absolute; left: -24px; width: 20px; height: 20px;
  border: none; background: none; border-radius: 5px; cursor: pointer;
  color: var(--muted); font-size: 15px; line-height: 1; padding: 0; opacity: 0;
}
.nb-row:hover .nb-del { opacity: 1; }
.nb-del:hover { background: rgba(220,38,38,0.14); color: #b91c1c; }

/* The "/" menu. */
.nb-slash {
  position: absolute; top: calc(100% + 4px); left: 0; z-index: 30; width: 212px;
  padding: 5px; background: var(--surface);
  border: 1px solid var(--border); border-radius: 11px;
  box-shadow: 0 14px 40px rgba(15,23,42,0.18);
  max-height: 280px; overflow-y: auto;
}
.nb-slash-item {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 7px 9px; border: none; border-radius: 7px; background: none;
  cursor: pointer; text-align: left; font: inherit; font-size: 13px; color: var(--text);
}
.nb-slash-item:hover, .nb-slash-item:focus-visible {
  background: color-mix(in srgb, var(--gold) 16%, transparent);
}
.nb-slash-ico {
  flex: 0 0 auto; width: 24px; height: 24px; display: flex;
  align-items: center; justify-content: center; border-radius: 6px;
  background: color-mix(in srgb, var(--muted) 12%, transparent);
  font-size: 12px; font-weight: 800; color: var(--muted);
}
.nb-slash-none { padding: 10px; font-size: 12px; color: var(--muted); text-align: center; }

/* Click-to-write space under the last line. */
.nb-tail { min-height: 180px; cursor: text; }

.nb-foot { margin-top: 26px; padding-top: 16px; border-top: 1px solid var(--border); }
.nb-sub {
  border: none; background: none; cursor: pointer; padding: 6px 8px; border-radius: 7px;
  font: inherit; font-size: 12.5px; font-weight: 700; color: var(--muted);
}
.nb-sub:hover { background: color-mix(in srgb, var(--gold) 13%, transparent); color: var(--text); }
.nb-kids { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 10px; }
.nb-kid {
  display: inline-flex; align-items: center; gap: 7px;
  padding: 7px 12px; border: 1px solid var(--border); border-radius: 9px;
  background: var(--bg); cursor: pointer; font: inherit; font-size: 12.5px;
  font-weight: 600; color: var(--text);
}
.nb-kid:hover { border-color: var(--gold); background: color-mix(in srgb, var(--gold) 10%, transparent); }

/* ── Nothing open yet ──────────────────────────────────────────── */
.nb-welcome {
  max-width: 460px; margin: 0 auto; padding: 16vh 28px 0; text-align: center;
}
.nb-welcome-ico { font-size: 54px; line-height: 1; margin-bottom: 14px; }
.nb-welcome h1 { font-size: 26px; font-weight: 800; letter-spacing: -0.5px; margin: 0 0 10px; }
.nb-welcome p { font-size: 14px; line-height: 1.75; color: var(--muted); margin: 0 0 10px; }
.nb-welcome-how { font-size: 13px !important; }
.nb-cta {
  margin-top: 14px; padding: 11px 22px; border: none; border-radius: 10px;
  background: var(--gold); color: #fff; cursor: pointer;
  font: inherit; font-size: 13.5px; font-weight: 800;
  box-shadow: 0 4px 14px color-mix(in srgb, var(--gold) 40%, transparent);
}
.nb-cta:hover:not(:disabled) { background: var(--gold-dark); }
.nb-cta:disabled { opacity: 0.55; cursor: default; }

/* The ☰ that opens the tree. Narrow screens only. */
.nb-pages {
  display: none; flex: 0 0 auto;
  width: 30px; height: 30px; margin-right: 2px;
  border: 1px solid var(--border); border-radius: 8px;
  background: var(--surface); cursor: pointer;
  font-size: 14px; line-height: 1; color: var(--text); padding: 0;
}

/* ── Phone ─────────────────────────────────────────────────────── */
/*
 * One pane at a time.
 *
 * The phone runs this app in landscape, so the screen is about 375px
 * tall. Stacking the two panes put the first line of writing below
 * the fold, behind a scroll past the whole list. So the tree becomes
 * a drawer: it is the whole screen until a page is open, and after
 * that it slides over the page from the ☰ and closes the moment you
 * pick something.
 */
@media (max-width: 860px) {
  .nb { grid-template-columns: 1fr; position: relative; }
  .nb-pages { display: block; }

  .nb-side {
    border-right: none;
    /* Over the page, not above it — the page keeps its full height. */
    position: absolute; inset: 0; z-index: 20;
    width: min(300px, 86%);
    box-shadow: 10px 0 30px rgba(15,23,42,0.14);
  }
  /* Before anything is open the tree IS the screen: full width, no
     shadow, nothing to slide over. */
  .nb[data-page="shut"] .nb-side {
    position: static; width: auto; box-shadow: none;
    border-bottom: 1px solid var(--border);
  }
  .nb[data-page="open"][data-tree="shut"] .nb-side { display: none; }

  .nb-page { padding: 12px 14px 40vh; }
  .nb-title { font-size: 28px; }
  .nb-icon { width: 38px; height: 38px; font-size: 27px; }
  .nb-doc { font-size: 15.5px; }
  .nb-welcome { padding: 6vh 20px 0; }
  .nb-welcome-ico { font-size: 40px; }
  .nb-welcome h1 { font-size: 21px; }
  .nb-welcome p { font-size: 13px; }
  /* 16px, or iOS zooms the page in on focus and will not zoom back. */
  .nb-search input { font-size: 16px; }
}
    `}</style>
  );
}
