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

/*
 * The ＋ is always there, faintly; the × only on hover.
 *
 * They were both hover-only, which was tidy and wrong: the page used
 * to carry its own "add a page inside this one" button, and when that
 * went the tree became the ONLY way to make a page — a way you had to
 * already know about to find. Adding is the everyday action, so it
 * stays visible. Deleting is rare and cannot be undone, so it keeps
 * hiding until the mouse is on the row that owns it.
 */
.nb-item-add, .nb-item-del {
  flex: 0 0 auto; width: 20px; height: 20px; border: none; background: none;
  border-radius: 5px; cursor: pointer; color: var(--muted);
  font-size: 14px; line-height: 1; padding: 0;
  transition: opacity .12s ease, background .12s ease, color .12s ease;
}
.nb-item-add { opacity: 0.4; }
.nb-item-del { opacity: 0; }
.nb-item:hover .nb-item-add, .nb-item--on .nb-item-add,
.nb-item:hover .nb-item-del,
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
/* Full width: the column cap goes, the breathing room does not. */
.nb[data-wide="yes"] .nb-page { max-width: none; padding-left: 52px; padding-right: 52px; }
/* That deep bottom padding is on purpose: it lets the last line of a
   long page sit in the middle of the screen instead of on the very
   bottom edge, which is where writing actually happens. */

.nb-bar {
  display: flex; align-items: center; gap: 7px;
  min-height: 26px; margin-bottom: 20px;
}
/* The welcome screen's bar: the ⋯ and nothing else. Padded to the
   same place the page's one sits, so the button does not jump when a
   page opens. */
.nb-bar--bare { padding: 18px 24px 0; margin-bottom: 0; }
.nb-bar-gap { flex: 1 1 auto; }
.nb-crumbs { display: flex; align-items: center; flex-wrap: wrap; min-width: 0; margin-right: 8px; }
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
  font-size: 38px; font-weight: 800; letter-spacing: -0.9px;
  line-height: 1.2; color: var(--text); padding: 3px 0;
}
/* Dark mode gives every input a surface; the title is not a box. */
[data-theme="dark"] .nb-title { background: none; }
.nb-title::placeholder { color: color-mix(in srgb, var(--muted) 45%, transparent); }

/* ── Blocks ────────────────────────────────────────────────────── */
/*
 * Font and size are set ONCE here and on the title, and everything
 * inside inherits. Headings and list markers are sized in em so they
 * stay in proportion at every size instead of needing a rule each.
 */
.nb {
  --face-sans: var(--nb-clean), system-ui, -apple-system, "Segoe UI", sans-serif;
  --face-serif: var(--nb-book), Georgia, "Times New Roman", serif;
  --face-hand: var(--nb-hand), "Segoe Print", "Bradley Hand", cursive;
  --face-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --face: var(--face-sans);
}
.nb[data-font="serif"] { --face: var(--face-serif); }
.nb[data-font="hand"] { --face: var(--face-hand); }
.nb[data-font="mono"] { --face: var(--face-mono); }
.nb-doc, .nb-title { font-family: var(--face); }
.nb[data-size="s"] .nb-doc { font-size: 14.5px; }
.nb[data-size="l"] .nb-doc { font-size: 18px; }

.nb-doc { font-size: 16px; font-weight: 450; line-height: 1.68; color: var(--text); }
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

.nb-line--h1 { font-size: 1.69em; font-weight: 800; letter-spacing: -0.5px; line-height: 1.3; margin-top: 18px; }
.nb-line--h2 { font-size: 1.31em; font-weight: 800; letter-spacing: -0.3px; line-height: 1.35; margin-top: 14px; }
.nb-line--h3 { font-size: 1.06em; font-weight: 800; line-height: 1.4; margin-top: 10px; }
.nb-row--quote { padding-left: 2px; }
.nb-line--quote {
  border-left: 3px solid var(--gold); padding-left: 12px;
  color: var(--muted); font-style: italic;
}
.nb-line--done { color: var(--muted); text-decoration: line-through; }

.nb-marker {
  flex: 0 0 auto; width: 18px; text-align: center; padding-top: 3px;
  color: var(--muted); font-size: 0.94em; line-height: 1.68; user-select: none;
}
/* Each depth's bullet is a different glyph at a different natural
   size, so they need sizing individually or ○ swamps • and ▪ vanishes. */
.nb-row--bullet[data-indent="1"] .nb-marker { font-size: 0.66em; }
.nb-row--bullet[data-indent="2"] .nb-marker { font-size: 0.74em; }
.nb-row--bullet[data-indent="3"] .nb-marker { font-size: 0.86em; }
/* A numbered marker grows: the fixed 18px of .nb-marker fits "3." and
   not "viii.", which overlapped the words beside it. Right-aligned so
   the dots line up down the list however wide the numerals get. */
.nb-marker--num {
  font-size: 0.84em; font-weight: 700; font-variant-numeric: tabular-nums;
  width: auto; min-width: 18px; text-align: right;
}

/* A list line is as wide as its words, so its buttons sit beside them.
   The gutter on the right is where "Done" goes when the pointer is on
   a line whose words fill the page: the button's own width is taken
   back with a negative margin, so pointing at a line never re-wraps
   it. When the line is being written in and the buttons do not fit,
   they go underneath and the words keep their width. */
.nb-row--list {
  --side: 0px; --gutter: 88px;
  cursor: text; flex-wrap: wrap; padding: 1px var(--gutter) 1px 4px;
  border-radius: 8px;
}
.nb-row--note { --side: 112px; }
.nb-row--dated { --day: 5.1em; }
.nb-row--list .nb-line {
  flex: 0 1 auto; min-width: 3.5em; max-width: calc(100% - 3em - var(--day, 0px) - var(--side));
}

/* The day the point was written. One width for every date, so the
   words after them line up down the list in any of the faces. */
.nb-date {
  position: relative; flex: 0 0 auto; box-sizing: border-box;
  width: 5.6em; margin-top: 4px; padding: 0 0.35em; border-radius: 6px;
  font-size: 0.8em; line-height: 2.05; font-weight: 500; text-align: center;
  font-variant-numeric: tabular-nums; white-space: nowrap; user-select: none;
  color: var(--muted);
}
.nb-date--next { opacity: 0.55; }
.nb-date:not(.nb-date--next):hover, .nb-date:focus-within {
  color: var(--text);
  background: color-mix(in srgb, var(--gold) 18%, transparent);
}
.nb-date input {
  position: absolute; inset: 0; width: 100%; height: 100%; min-width: 0;
  margin: 0; padding: 0; border: none; opacity: 0; cursor: pointer; font-size: 16px;
}
.nb-row--list:not([data-indent]) { margin-top: 5px; }
/* A point with points under it is a heading of a kind. */
.nb-row--head .nb-line { font-weight: 650; }

/* The line down the side that says which point these belong to. One
   for each level, drawn in the space the line is pushed in by. */
.nb-row--list[data-indent]::before {
  content: ""; position: absolute; top: -1px; bottom: -1px;
  left: calc(-1 * var(--deep) + 13px); width: calc(var(--deep) - 13px);
  background: repeating-linear-gradient(to right,
    color-mix(in srgb, var(--muted) 26%, transparent) 0 1px, transparent 1px 26px);
  pointer-events: none;
}

/* ── Done ── */
.nb-row--done {
  background: color-mix(in srgb, #16a34a 11%, transparent);
}
.nb-row--done .nb-line { text-decoration-color: color-mix(in srgb, #16a34a 70%, transparent); }
/* Under a done point: quiet, but not struck out. Nobody said these
   were finished one by one. */
.nb-row--under .nb-line, .nb-row--under .nb-marker { opacity: 0.55; }
.nb-row--done.nb-row--head .nb-line { font-weight: inherit; }
.nb-tick {
  flex: 0 0 auto; width: 18px; height: 18px; margin-top: 7px; padding: 0;
  border: none; border-radius: 50%; background: #15803d; color: #fff;
  font-size: 11px; font-weight: 900; line-height: 1; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
}
.nb-tick:hover { background: #166534; }
.nb-note {
  flex: 0 0 auto; align-self: flex-start; margin: 7px 0 0 4px; white-space: nowrap;
  font-family: var(--face-sans); font-size: 12px; font-variant-numeric: tabular-nums;
  font-weight: 650; line-height: 1.5; color: #15803d; user-select: none;
}
[data-theme="dark"] .nb-note { color: #4ade80; }

/* How much of the page is finished. */
.nb-prog {
  display: flex; align-items: center; gap: 10px; margin: 2px 0 12px;
  font-size: 12px; font-weight: 700; color: var(--muted);
}
.nb-prog-bar {
  flex: 0 1 150px; height: 6px; border-radius: 99px; overflow: hidden;
  background: color-mix(in srgb, var(--muted) 20%, transparent);
}
.nb-prog-bar i {
  display: block; height: 100%; border-radius: 99px; background: #16a34a;
  transition: width .3s ease;
}
.nb-prog-n { white-space: nowrap; }
.nb-prog-btn {
  border: 1px solid var(--border); border-radius: 7px; background: var(--surface);
  padding: 3px 10px; cursor: pointer; color: var(--muted);
  font: inherit; font-size: 12px; font-weight: 700;
}
.nb-prog-btn:hover { border-color: var(--gold); color: var(--text); }

/* ── The buttons beside the line being written ── */
.nb-subtools {
  display: none; flex: 0 0 auto; gap: 6px; padding: 3px 0 0 8px;
  margin-right: calc(-1 * var(--gutter));
}
.nb-row--list:focus-within .nb-subtools { display: flex; }
/* Pointing at a line shows Done and nothing else: the one thing worth
   doing to a line without going into it. */
@media (hover: hover) and (min-width: 861px) {
  .nb-row--list:hover .nb-subtools { display: flex; }
  .nb-row--list:not(:focus-within) .nb-subbtn:not(.nb-subbtn--done):not(.nb-subbtn--undo) { display: none; }
}
.nb-subbtn {
  border: 1px solid var(--border); border-radius: 7px; background: var(--surface);
  padding: 3px 9px; cursor: pointer; white-space: nowrap; color: var(--muted);
  font-family: var(--face-sans); font-size: 12px;
  font-weight: 700; line-height: 1.4;
}
.nb-subbtn:hover { border-color: var(--gold); color: var(--text); }
.nb-subbtn--done {
  color: #15803d; border-color: color-mix(in srgb, #16a34a 45%, var(--border));
}
.nb-subbtn--done:hover { background: #15803d; border-color: #15803d; color: #fff; }
[data-theme="dark"] .nb-subbtn--done { color: #4ade80; }
[data-theme="dark"] .nb-subbtn--done:hover { color: #fff; }
.nb-subpair { display: inline-flex; }
.nb-subpair .nb-subbtn:first-child { border-radius: 7px 0 0 7px; }
.nb-subpair .nb-subbtn:last-child { border-radius: 0 7px 7px 0; margin-left: -1px; }
.nb-subpair .nb-subbtn:hover { position: relative; }
.nb-subbtn[aria-disabled="true"] {
  cursor: default; color: color-mix(in srgb, var(--muted) 45%, transparent);
  border-color: var(--border);
}
/* Narrow screens: under the words, or a long line would be squeezed
   into half its width the moment it was tapped. */
@media (max-width: 860px) {
  .nb-row--list { --gutter: 4px; }
  .nb-row--list .nb-subtools {
    flex: 1 0 100%; flex-wrap: wrap; margin-right: 0; padding: 2px 0 7px 25px;
  }
  .nb-subbtn { padding: 7px 12px; font-size: 13px; }
}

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

/* ── The date on a page ────────────────────────────────────────── */
.nb-due-wrap { position: relative; flex: 0 0 auto; margin-left: auto; }
.nb-due {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 4px 9px; border: 1px solid var(--border); border-radius: 999px;
  background: var(--surface); cursor: pointer;
  font: inherit; font-size: 11.5px; font-weight: 700; color: var(--muted);
  white-space: nowrap;
}
.nb-due:hover { border-color: var(--gold); color: var(--text); }
.nb-due--set {
  color: var(--text);
  border-color: var(--gold);
  background: color-mix(in srgb, var(--gold) 14%, transparent);
}
/* A date that has passed stops being decoration. */
.nb-due--late {
  color: #b91c1c; border-color: rgba(185,28,28,0.45);
  background: rgba(220,38,38,0.1);
}

.nb-duebox {
  position: absolute; top: 30px; right: 0; z-index: 40; width: 232px;
  padding: 10px; background: var(--surface);
  border: 1px solid var(--border); border-radius: 12px;
  box-shadow: 0 16px 44px rgba(15,23,42,0.18);
  text-align: left;
}
.nb-duequick { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; margin-bottom: 8px; }
.nb-duequick button {
  padding: 7px 2px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--bg); cursor: pointer;
  font: inherit; font-size: 11px; font-weight: 700; color: var(--text);
}
.nb-duequick button:hover { border-color: var(--gold); background: color-mix(in srgb, var(--gold) 12%, transparent); }
.nb-dueinput {
  width: 100%; padding: 8px 10px; border: 1px solid var(--border);
  border-radius: 9px; background: var(--bg); color: var(--text);
  /* 16px or iOS zooms the page when the field takes focus. */
  font: inherit; font-size: 16px;
}
.nb-duenote { margin: 8px 2px 0; font-size: 10.5px; line-height: 1.5; color: var(--muted); }

/* Heading row: the label, and the one button that throws work away.
   Kept here at the top, clear of where a native date/time popup
   drops and then vanishes. */
.nb-duehead { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.nb-duehead .nb-menu-label { padding-bottom: 6px; }
.nb-duedrop {
  flex: 0 0 auto; padding: 1px 6px 2px; border: 1px solid transparent;
  border-radius: 6px; background: none; cursor: pointer;
  font: inherit; font-size: 10.5px; font-weight: 700; color: #b91c1c;
}
.nb-duedrop:hover { border-color: #fecaca; background: rgba(220,38,38,0.08); }

/* Once / day / week / month / year. */
.nb-rep {
  display: grid; grid-template-columns: repeat(5, 1fr); gap: 3px;
  margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border);
}
.nb-rep[aria-disabled="true"] { opacity: 0.4; }
.nb-rep-btn {
  padding: 5px 1px; border: 1px solid var(--border); border-radius: 7px;
  background: var(--bg); cursor: pointer;
  font: inherit; font-size: 9.5px; font-weight: 800; color: var(--muted);
  letter-spacing: 0.01em; text-transform: capitalize;
}
.nb-rep-btn:hover:not(:disabled) { border-color: var(--gold); color: var(--text); }
.nb-rep-btn:disabled { cursor: default; }
.nb-rep-btn--on {
  border-color: var(--gold); color: var(--text);
  background: color-mix(in srgb, var(--gold) 22%, transparent);
}

/* The same fact, small, beside the name in the tree. */
.nb-due-dot {
  flex: 0 0 auto; padding: 1px 6px; border-radius: 999px;
  background: color-mix(in srgb, var(--gold) 20%, transparent);
  color: var(--text); font-size: 9.5px; font-weight: 800; white-space: nowrap;
}
.nb-due-dot--late { background: rgba(220,38,38,0.16); color: #b91c1c; }

/* ── A reminder line inside a page ─────────────────────────────── */
.nb-row--remind {
  align-items: center;
  gap: 8px;
  padding: 5px 9px;
  margin: 3px 0;
  border-radius: 10px;
  background: color-mix(in srgb, var(--gold) 9%, transparent);
  border: 1px solid color-mix(in srgb, var(--gold) 28%, transparent);
}
.nb-marker--rem { font-size: 0.95em; opacity: 0.85; }
.nb-line--remind { font-weight: 600; }

.nb-rc { position: relative; flex: 0 0 auto; }
.nb-rc-btn {
  padding: 3px 8px; border: 1px dashed var(--border); border-radius: 999px;
  background: var(--surface); cursor: pointer; white-space: nowrap;
  font: inherit; font-size: 11px; font-weight: 700; color: var(--muted);
}
.nb-rc-btn:hover { border-color: var(--gold); color: var(--text); }
.nb-rc-btn--set {
  border-style: solid; border-color: var(--gold); color: var(--text);
  background: color-mix(in srgb, var(--gold) 18%, transparent);
}
.nb-rc-btn--late {
  border-color: rgba(185,28,28,0.5); color: #b91c1c;
  background: rgba(220,38,38,0.1);
}
.nb-rc-box {
  position: absolute; top: 26px; right: 0; z-index: 40; width: 218px;
  padding: 10px; background: var(--surface);
  border: 1px solid var(--border); border-radius: 12px;
  box-shadow: 0 16px 44px rgba(15,23,42,0.18);
  text-align: left;
}
.nb-rc-time, .nb-duetime { margin-top: 6px; }

/* ── Undo / redo ───────────────────────────────────────────────── */
.nb-undo { display: flex; gap: 1px; flex: 0 0 auto; }
.nb-undo button {
  width: 28px; height: 28px; border: none; border-radius: 7px;
  background: none; cursor: pointer; color: var(--text); padding: 0;
  display: flex; align-items: center; justify-content: center;
}
.nb-undo svg { width: 17px; height: 17px; }
.nb-undo button:hover:not(:disabled) {
  background: color-mix(in srgb, var(--gold) 16%, transparent); color: var(--text);
}
/* Greyed, not hidden: an arrow that vanishes when there is nothing to
   undo moves the buttons beside it every time you type. */
.nb-undo button:disabled { opacity: 0.25; cursor: default; }

/* ── The ⋯ menu ────────────────────────────────────────────────── */
.nb-menu-wrap { position: relative; flex: 0 0 auto; }
.nb-menu-btn {
  width: 26px; height: 26px; border: none; border-radius: 7px;
  background: none; cursor: pointer; color: var(--muted);
  font-size: 17px; line-height: 1; padding: 0;
}
.nb-menu-btn:hover { background: color-mix(in srgb, var(--gold) 16%, transparent); color: var(--text); }

.nb-menu {
  position: absolute; top: 32px; right: 0; z-index: 40; width: 268px;
  padding: 10px; background: var(--surface);
  border: 1px solid var(--border); border-radius: 12px;
  box-shadow: 0 16px 44px rgba(15,23,42,0.18);
  text-align: left;
}
.nb-menu-label {
  font-size: 10px; font-weight: 800; letter-spacing: 0.09em;
  text-transform: uppercase; color: var(--muted);
  padding: 2px 2px 6px;
}
.nb-menu-sep { height: 1px; background: var(--border); margin: 10px 2px; }

.nb-fonts { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; margin-bottom: 12px; }
.nb-font {
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  padding: 9px 4px; border: 1px solid var(--border); border-radius: 9px;
  background: var(--bg); cursor: pointer; color: var(--text);
}
.nb-font:hover { border-color: var(--gold); }
.nb-font--on {
  border-color: var(--gold);
  background: color-mix(in srgb, var(--gold) 15%, transparent);
  box-shadow: inset 0 0 0 1px var(--gold);
}
/* Each button is set in the face it sells, so the choice is the
   sample rather than the word next to it. */
.nb-font-aa { font-size: 19px; line-height: 1.1; }
.nb-font-name { font-size: 10.5px; font-weight: 700; color: var(--muted); font-family: var(--font-sans, inherit); }
.nb-font--sans  .nb-font-aa { font-family: var(--face-sans); }
.nb-font--serif .nb-font-aa { font-family: var(--face-serif); }
.nb-font--hand  .nb-font-aa { font-family: var(--face-hand); }
.nb-font--mono  .nb-font-aa { font-family: var(--face-mono); }

.nb-sizes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.nb-size {
  padding: 7px 4px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--bg); cursor: pointer;
  font: inherit; font-size: 11.5px; font-weight: 700; color: var(--text);
}
.nb-size:hover { border-color: var(--gold); }
.nb-size--on {
  border-color: var(--gold);
  background: color-mix(in srgb, var(--gold) 15%, transparent);
  box-shadow: inset 0 0 0 1px var(--gold);
}

.nb-toggle {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  width: 100%; padding: 7px 4px; border: none; border-radius: 8px;
  background: none; cursor: pointer; text-align: left;
  font: inherit; font-size: 12.5px; font-weight: 700; color: var(--text);
}
.nb-toggle:hover { background: color-mix(in srgb, var(--gold) 11%, transparent); }
.nb-toggle small {
  display: block; font-size: 10.5px; font-weight: 500; color: var(--muted);
  margin-top: 2px; line-height: 1.4;
}
.nb-switch {
  flex: 0 0 auto; width: 34px; height: 19px; border-radius: 999px;
  background: color-mix(in srgb, var(--muted) 32%, transparent);
  position: relative; transition: background .15s ease;
}
.nb-switch i {
  position: absolute; top: 2px; left: 2px; width: 15px; height: 15px;
  border-radius: 50%; background: #fff; transition: left .15s ease;
  box-shadow: 0 1px 3px rgba(0,0,0,0.25);
}
.nb-switch--on { background: var(--gold); }
.nb-switch--on i { left: 17px; }

/* ── The app's own menu, folded away ───────────────────────────── */
/*
 * Only while the notepad is open (the class is added on mount and
 * removed on the way out). The department menu becomes a thin rail
 * down the left edge with an arrow; pressing it opens the same
 * slide-in drawer the storekeeper roles already use, so every link
 * is still one press away and nothing had to be rebuilt.
 */
/*
 * The notepad is the whole content area, not a document sitting in
 * it: .page-content's 1720px cap and 24/28px padding would box a
 * two-pane app inside a dead strip and leave the tree floating. Uses
 * the same :has() opt-in the finance and dispatch pages use, so no
 * body class has to be set and unset across navigations.
 */
.page-content:has(> .nb) { max-width: none; padding: 0; gap: 0; }

.app-shell.notes-focus { grid-template-columns: 1fr; --content-left: 0px; }
.app-shell.notes-focus .sidebar {
  position: fixed; top: 0; bottom: 0; left: 0; z-index: 300;
  width: var(--sidebar-width);
  transform: translateX(-100%);
  transition: transform .22s ease;
}
.app-shell.notes-focus .sidebar.sidebar-mobile-open { transform: translateX(0); }

.app-shell.notes-focus .hamburger-btn {
  display: flex; align-items: center; justify-content: center;
  position: fixed; left: 0; top: 50%; transform: translateY(-50%);
  z-index: 301;
  /* The rail: a hairline you can still hit. */
  width: 15px; height: 86px; padding: 0;
  border: 1px solid var(--border); border-left: none;
  border-radius: 0 7px 7px 0;
  background: var(--sidebar-bg); color: var(--gold);
  font-size: 9px; line-height: 1; cursor: pointer;
  transition: width .15s ease, background .15s ease;
}
.app-shell.notes-focus .hamburger-btn:hover { width: 21px; }
/* The ☰ / ✕ the button carries is the wrong sign for a rail that
   slides a panel out, so the glyph is replaced rather than the
   markup — the arrow turns round when the drawer is open. */
.app-shell.notes-focus .hamburger-btn { font-size: 0; }
.app-shell.notes-focus .hamburger-btn::after { content: "›"; font-size: 15px; font-weight: 700; }
.app-shell.notes-focus .sidebar.sidebar-mobile-open ~ .hamburger-btn::after { content: "‹"; }
.app-shell.notes-focus .hamburger-btn[aria-expanded="true"]::after { content: "‹"; }

.app-shell.notes-focus .sidebar-backdrop {
  display: block; position: fixed; inset: 0;
  background: rgba(0,0,0,0.45); z-index: 290;
}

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
/* A phone held upright — where a reminder's link lands. The bar has
   to carry ☰, the clock, undo/redo and ⋯ in 375px, which it cannot do
   with a breadcrumb as well. The trail goes: the page's own title is
   the line underneath it, and the ☰ reaches the rest. */
@media (max-width: 560px) {
  .nb-crumbs { display: none; }
  .nb-bar { gap: 5px; }
  .nb-due-wrap { margin-left: 0; }
  .nb-due { max-width: 42vw; overflow: hidden; text-overflow: ellipsis; }
  /* The words get the whole width. The done date keeps to the right
     edge: beside short words, and on a line of its own under long
     ones, which with two dates on the row would have had half. */
  .nb-row--note { --side: 0px; }
  .nb-note { margin: 5px 4px 3px auto; }
}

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

/* ── The lock (mig 249) ────────────────────────────────────────── */

/* Nothing here marks a ROW any more. Under mig 246 a locked notebook
   greyed back in the list with a padlock where its icon would be;
   with one door at the front there is no such row to draw, because a
   browser reading this stylesheet has already come through it. */

.nb-lockall {
  margin: 0 12px 10px; padding: 7px 10px; border-radius: 9px;
  border: 1px solid var(--border); background: var(--surface);
  color: var(--muted); font: inherit; font-size: 11.5px; font-weight: 700;
  cursor: pointer; text-align: center;
}
.nb-lockall:hover:not(:disabled) {
  color: var(--text); border-color: color-mix(in srgb, var(--gold) 55%, var(--border));
}
.nb-lockall:disabled { opacity: 0.5; cursor: default; }


/* The menu's own rows. Two lines, because "remove the password" needs
   to say what that leaves behind and a tooltip is not a place to put
   something somebody should read before pressing. */
.nb-menu-row {
  display: block; width: 100%; text-align: left; border: none; background: none;
  padding: 8px 10px; border-radius: 8px; cursor: pointer; font: inherit; color: var(--text);
}
.nb-menu-row:hover { background: color-mix(in srgb, var(--gold) 12%, transparent); }
.nb-menu-row span { display: block; font-size: 12.5px; font-weight: 700; }
.nb-menu-row small {
  display: block; margin-top: 2px; font-size: 10.5px; line-height: 1.45; color: var(--muted);
}

/* The dialog's inputs. The door's own are in notes-gate.tsx, which
   ships without this stylesheet. */
.nb-modal input {
  width: 100%; padding: 11px 13px; border-radius: 10px;
  border: 1px solid var(--border); background: var(--surface); color: var(--text);
  /* 16px, or iOS zooms the page in on focus and will not zoom back. */
  font: inherit; font-size: 16px; letter-spacing: 0.08em;
}
.nb-modal input:focus {
  outline: none; border-color: color-mix(in srgb, var(--gold) 65%, var(--border));
}
.nb-modal-no {
  margin: 12px 0 0; font-size: 12.5px; font-weight: 700;
  color: var(--danger, #c0392b);
}

/* ── Setting and removing one ──────────────────────────────────── */

/* Fixed, and a direct child of .nb — nothing above it carries a
   transform, which would otherwise become the containing block and
   leave the dialog pinned to a scrolling column instead of the
   window. This codebase has been bitten by that before. */
.nb-modal-wrap {
  position: fixed; inset: 0; z-index: 400;
  display: flex; align-items: center; justify-content: center; padding: 20px;
  background: color-mix(in srgb, #000 42%, transparent);
}
.nb-modal {
  width: 100%; max-width: 420px; max-height: 92vh; overflow-y: auto;
  background: var(--bg); border: 1px solid var(--border); border-radius: 14px;
  padding: 20px; box-shadow: 0 24px 60px rgba(0,0,0,0.3);
}
.nb-modal h2 { font-size: 17px; font-weight: 800; margin: 0 0 8px; letter-spacing: -0.3px; }
.nb-modal-sub {
  font-size: 13px; line-height: 1.65; color: var(--muted); margin: 0 0 16px;
  overflow-wrap: anywhere;
}
.nb-modal form { display: flex; flex-direction: column; gap: 10px; }
.nb-modal-warn {
  margin: 2px 0 0; padding: 10px 12px; border-radius: 9px;
  background: color-mix(in srgb, var(--gold) 13%, transparent);
  border: 1px solid color-mix(in srgb, var(--gold) 38%, var(--border));
  font-size: 11.5px; line-height: 1.6; color: var(--text);
}
.nb-modal-row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 6px; }
.nb-modal-ghost, .nb-modal-go {
  border-radius: 9px; padding: 9px 16px; font: inherit; font-size: 12.5px;
  font-weight: 700; cursor: pointer;
}
.nb-modal-ghost { border: 1px solid var(--border); background: var(--surface); color: var(--muted); }
.nb-modal-go { border: none; background: var(--gold); color: #1a1205; }
.nb-modal-go--warn { background: var(--danger, #c0392b); color: #fff; }
.nb-modal-go:disabled, .nb-modal-ghost:disabled { opacity: 0.5; cursor: default; }

    `}</style>
  );
}
