"use client";

/**
 * My Day's look.
 *
 * Built to be turned round and shown to somebody. That means the day
 * reads top to bottom like a page of a diary — times down the left,
 * a rail joining them, durations lined up on the right where they can
 * be added up by eye. The only loud thing is what is running right
 * now, because that is the only thing that needs a decision.
 */
export function WorkLogStyles() {
  return (
    <style>{`
.wl-wrap {
  --live: #2f7d4f;
  --rail: color-mix(in srgb, var(--border) 80%, transparent);
  max-width: 880px; margin: 0 auto;
}

/* ── Head ──────────────────────────────────────────────────────── */
.wl-head { display: flex; align-items: flex-end; gap: 16px; flex-wrap: wrap; margin-bottom: 14px; }
.wl-h1 { font-size: 21px; font-weight: 800; letter-spacing: -0.01em; margin: 0; }
.wl-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
.wl-nav { margin-left: auto; display: flex; gap: 6px; align-items: center; }

.wl-btn {
  padding: 8px 14px; border: 1px solid var(--border); border-radius: 10px;
  background: var(--surface); color: var(--text); cursor: pointer;
  font: inherit; font-size: 13px; font-weight: 700;
}
.wl-btn:hover:not(:disabled) { background: var(--bg); }
.wl-btn:disabled { opacity: 0.45; cursor: default; }
.wl-btn--go { background: var(--live); border-color: var(--live); color: #fff; }
.wl-btn--go:hover:not(:disabled) { filter: brightness(1.08); background: var(--live); }
.wl-btn--on { background: var(--bg); }
.wl-btn--drop { border-color: #d9534f33; color: #b4322e; }
.wl-btn--drop:hover:not(:disabled) { background: #d9534f12; }
.wl-nowrap { white-space: nowrap; }
.wl-grow { flex: 1; }

.wl-err {
  margin: 10px 0; padding: 9px 12px; border-radius: 10px;
  background: #d9534f14; color: #b4322e; font-size: 12.5px; font-weight: 600;
}

/* ── The week ──────────────────────────────────────────────────── */
.wl-week {
  display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px;
  padding: 12px; margin-bottom: 14px;
  border: 1px solid var(--border); border-radius: 14px; background: var(--surface);
}
.wl-wk {
  display: grid; justify-items: center; gap: 5px;
  padding: 6px 2px 5px; border: 1px solid transparent; border-radius: 10px;
  background: transparent; cursor: pointer; font: inherit;
}
.wl-wk:hover { background: var(--bg); }
.wl-wk--on { border-color: var(--border); background: var(--bg); }
.wl-wk-bar {
  display: flex; align-items: flex-end; justify-content: center;
  width: 100%; height: 46px;
}
.wl-wk-bar > span {
  width: 60%; max-width: 26px; min-height: 2px; border-radius: 4px 4px 2px 2px;
  background: color-mix(in srgb, var(--live) 62%, transparent);
}
.wl-wk--on .wl-wk-bar > span { background: var(--live); }
.wl-wk-d { font-size: 11px; font-weight: 800; color: var(--muted); text-transform: uppercase; }
.wl-wk-n { font-size: 10px; font-weight: 700; color: var(--muted); font-variant-numeric: tabular-nums; }
.wl-wk--on .wl-wk-n { color: var(--text); }

/* ── What is running ───────────────────────────────────────────── */
.wl-live { display: grid; gap: 9px; margin-bottom: 12px; }
.wl-live-card {
  display: flex; align-items: center; gap: 13px; padding: 15px 17px;
  border: 1.5px solid color-mix(in srgb, var(--live) 45%, var(--border));
  border-radius: 15px;
  background: linear-gradient(100deg, color-mix(in srgb, var(--live) 9%, var(--surface)), var(--surface) 62%);
}
.wl-live-dot {
  width: 10px; height: 10px; flex: none; border-radius: 50%; background: var(--live);
  box-shadow: 0 0 0 0 color-mix(in srgb, var(--live) 55%, transparent);
  animation: wlPulse 2.1s ease-out infinite;
}
@keyframes wlPulse {
  70% { box-shadow: 0 0 0 9px transparent; }
  100% { box-shadow: 0 0 0 0 transparent; }
}
.wl-live-main { min-width: 0; flex: 1; }
.wl-live-label {
  font-size: 10px; font-weight: 800; letter-spacing: 0.1em;
  text-transform: uppercase; color: var(--live);
}
.wl-live-title { font-size: 16px; font-weight: 750; margin-top: 1px; overflow-wrap: anywhere; }
.wl-live-meta { font-size: 12px; color: var(--muted); margin-top: 2px; }
.wl-live-right { display: flex; align-items: center; gap: 12px; flex: none; }
.wl-live-clock {
  font-size: 19px; font-weight: 800; font-variant-numeric: tabular-nums;
  color: var(--live); letter-spacing: -0.01em;
}

/* ── Clocking on ───────────────────────────────────────────────── */
.wl-start {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 12px; margin-bottom: 16px;
  border: 1px solid var(--border); border-radius: 14px; background: var(--surface);
}
.wl-start-in {
  flex: 1 1 260px; min-width: 0; padding: 11px 13px;
  border: 1px solid var(--border); border-radius: 10px;
  background: var(--bg); color: var(--text);
  /* 16px, or iOS zooms the page the moment this takes focus. */
  font: inherit; font-size: 16px;
}
.wl-start-in:focus { outline: 2px solid var(--live); outline-offset: 1px; }
.wl-start-at {
  display: flex; align-items: center; gap: 7px; flex: none;
  font-size: 11px; font-weight: 800; letter-spacing: 0.07em;
  text-transform: uppercase; color: var(--muted);
}
.wl-start-at input {
  padding: 9px 10px; border: 1px solid var(--border); border-radius: 10px;
  background: var(--bg); color: var(--text); font: inherit; font-size: 13px;
}
.wl-again {
  flex-basis: 100%; display: flex; align-items: center; gap: 7px; flex-wrap: wrap;
  padding-top: 3px; font-size: 11px; font-weight: 700; color: var(--muted);
}
.wl-chip {
  max-width: 230px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 4px 11px; border: 1px solid var(--border); border-radius: 999px;
  background: var(--bg); color: var(--text); cursor: pointer;
  font: inherit; font-size: 11.5px; font-weight: 650;
}
.wl-chip:hover { border-color: var(--live); color: var(--live); }

/* ── The day ───────────────────────────────────────────────────── */
.wl-dayp { border: 1px solid var(--border); border-radius: 15px; background: var(--surface); padding: 14px 16px 12px; }
.wl-dayp-h {
  display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap;
  padding-bottom: 11px; border-bottom: 1px solid var(--border);
  font-size: 11px; font-weight: 800; letter-spacing: 0.09em;
  text-transform: uppercase; color: var(--muted);
}
.wl-dayp-tot { margin-left: auto; text-transform: none; letter-spacing: 0; font-size: 12.5px; font-weight: 700; color: var(--text); }

.wl-empty { padding: 26px 4px 24px; text-align: center; font-size: 13px; color: var(--muted); line-height: 1.6; }

.wl-list { list-style: none; margin: 0; padding: 0; }

.wl-row {
  display: grid; grid-template-columns: 90px 16px minmax(0, 1fr) auto;
  align-items: stretch; gap: 10px; padding: 11px 0;
}
.wl-when {
  display: grid; align-content: start; gap: 1px; padding-top: 1px;
  font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; text-align: right;
}
/* "−1d 10:00 pm" stays on one line, or the column reads as three
   separate times stacked up. */
.wl-when > span { white-space: nowrap; }
.wl-when-to { color: var(--muted); font-weight: 600; }
.wl-cross {
  font-style: normal; font-size: 9.5px; font-weight: 800; letter-spacing: 0.02em;
  color: var(--muted); opacity: 0.8; vertical-align: 1px;
}
.wl-row--live .wl-when-to { color: var(--live); }

.wl-rail { display: flex; justify-content: center; position: relative; }
.wl-rail::before {
  content: ""; position: absolute; top: 0; bottom: -11px; width: 2px;
  background: var(--rail);
}
.wl-list > li:last-child .wl-rail::before { bottom: 50%; }
.wl-rail > span {
  position: relative; z-index: 1; margin-top: 4px;
  width: 9px; height: 9px; border-radius: 50%;
  background: var(--surface); border: 2px solid var(--rail);
}
.wl-row--live .wl-rail > span { border-color: var(--live); background: var(--live); }

.wl-body { min-width: 0; }
.wl-title {
  display: block; width: 100%; padding: 0; border: none; background: none;
  text-align: left; cursor: pointer; color: var(--text);
  font: inherit; font-size: 14.5px; font-weight: 700; line-height: 1.35;
  overflow-wrap: anywhere;
}
.wl-title:hover { color: var(--live); text-decoration: underline; text-underline-offset: 3px; }
.wl-detail { font-size: 12.5px; color: var(--muted); line-height: 1.55; margin-top: 2px; white-space: pre-wrap; }

.wl-right { display: flex; align-items: flex-start; gap: 9px; }
.wl-dur {
  padding: 3px 10px; border-radius: 999px; background: var(--bg);
  font-size: 12px; font-weight: 800; font-variant-numeric: tabular-nums; color: var(--text);
  white-space: nowrap;
}
.wl-dur--live { background: color-mix(in srgb, var(--live) 14%, transparent); color: var(--live); }
.wl-mini {
  padding: 3px 11px; border: 1px solid var(--live); border-radius: 999px;
  background: transparent; color: var(--live); cursor: pointer;
  font: inherit; font-size: 11.5px; font-weight: 750;
}
.wl-mini:hover { background: var(--live); color: #fff; }

.wl-gap {
  margin: 2px 0 2px 106px; padding: 3px 0;
  font-size: 11px; font-weight: 650; color: var(--muted); opacity: 0.75;
}
.wl-gap::before { content: "⋯ "; }

.wl-add {
  width: 100%; margin-top: 10px; padding: 10px;
  border: 1px dashed var(--border); border-radius: 11px;
  background: transparent; color: var(--muted); cursor: pointer;
  font: inherit; font-size: 12.5px; font-weight: 700;
}
.wl-add:hover { border-color: var(--live); color: var(--live); }

/* ── The sheet ─────────────────────────────────────────────────── */
.wl-modal {
  position: fixed; inset: 0; z-index: 300; display: flex;
  align-items: center; justify-content: center; padding: 18px;
  background: rgba(15,23,42,0.42); backdrop-filter: blur(3px);
}
.wl-sheet {
  width: min(560px, 100%); max-height: calc(100vh - 36px); overflow-y: auto;
  padding: 20px 22px; border-radius: 17px; background: var(--surface);
  box-shadow: 0 24px 70px rgba(15,23,42,0.3);
}
.wl-sheet h3 { margin: 0; font-size: 17px; font-weight: 800; }
.wl-lead { margin: 5px 0 15px; font-size: 12.5px; color: var(--muted); line-height: 1.55; }

.wl-f { display: grid; gap: 5px; margin-bottom: 12px; }
.wl-f > span {
  font-size: 11px; font-weight: 800; letter-spacing: 0.07em;
  text-transform: uppercase; color: var(--muted);
}
.wl-f > span i { font-style: normal; font-weight: 600; text-transform: none; letter-spacing: 0; opacity: 0.8; }
.wl-f input, .wl-f textarea {
  width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px;
  background: var(--bg); color: var(--text); font: inherit; font-size: 16px;
}
.wl-f textarea { min-height: 76px; resize: vertical; line-height: 1.55; }
.wl-f input:focus, .wl-f textarea:focus { outline: 2px solid var(--live); outline-offset: 1px; }
.wl-f2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

.wl-sheet-foot { display: flex; align-items: center; gap: 8px; margin-top: 4px; }

/* ── Narrow ────────────────────────────────────────────────────── */
@media (max-width: 620px) {
  .wl-row { grid-template-columns: 84px 14px minmax(0, 1fr); gap: 8px; }
  .wl-right { grid-column: 3; justify-content: flex-start; margin-top: 4px; }
  .wl-gap { margin-left: 98px; }
  .wl-live-card { flex-wrap: wrap; }
  .wl-live-right { width: 100%; justify-content: space-between; }
  .wl-f2 { grid-template-columns: 1fr; }
  .wl-start-at { flex: 1 1 100%; }
  .wl-start-at input { flex: 1; }
  /* The one button on this card, so it gets the width. Hunting for a
     small Start with a thumb is how a register stops being kept. */
  .wl-start > button[type="submit"] { flex: 1 1 100%; padding: 12px; }
  /* Two shortcuts is a help; four is a wall of chips above the thing
     you were going to type into. */
  .wl-again .wl-chip:nth-of-type(n+3) { display: none; }
  .wl-week { gap: 3px; padding: 10px 7px; }
  .wl-wk-n { font-size: 9px; }
}
`}</style>
  );
}
