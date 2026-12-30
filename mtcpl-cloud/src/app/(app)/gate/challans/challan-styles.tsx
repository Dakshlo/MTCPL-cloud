/** Shared look of the three office pages (mig 252). */
export function ChallanStyles() {
  return (
    <style>{`
.gc { max-width: 1040px; width: 100%; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.gc-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.gc-head h1 { font-size: 21px; font-weight: 800; margin: 0; }
.gc-gap { flex: 1 1 auto; }
.gc-back { color: var(--muted); font-size: 13px; font-weight: 600; text-decoration: none; }
.gc-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  padding: 9px 15px; border-radius: 9px; border: 1px solid var(--border);
  background: var(--surface); color: var(--text); font-size: 13.5px; font-weight: 700;
  cursor: pointer; text-decoration: none; font-family: inherit;
}
.gc-btn--main { background: #8a5f14; border-color: #8a5f14; color: #fff; }
.gc-btn--bad { color: var(--danger); }
.gc-btn:disabled { opacity: .55; cursor: default; }
.gc-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
.gc-card h2 { font-size: 14.5px; font-weight: 800; margin: 0 0 11px; }
.gc-tabs { display: flex; gap: 7px; flex-wrap: wrap; }
.gc-tab {
  padding: 7px 13px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface);
  color: var(--text); font-size: 13px; font-weight: 700; cursor: pointer; font-family: inherit;
}
.gc-tab--on { background: var(--text); color: var(--bg); border-color: var(--text); }
.gc-row {
  display: grid; grid-template-columns: 128px minmax(0, 1fr) auto; gap: 14px; align-items: center;
  padding: 13px 16px; border-bottom: 1px solid var(--border); color: var(--text); text-decoration: none;
}
.gc-row:last-child { border-bottom: none; }
.gc-row:hover { background: var(--surface-alt); }
.gc-no { font-weight: 800; font-variant-numeric: tabular-nums; font-size: 13.5px; }
.gc-party { font-weight: 700; font-size: 14.5px; }
.gc-sub { font-size: 12.5px; color: var(--muted); margin-top: 2px; line-height: 1.5; }
.gc-clamp { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.gc-late { color: var(--danger); font-weight: 700; }
.gc-st { padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 800; white-space: nowrap; border: 1px solid var(--border); color: var(--muted); }
.gc-st--check { background: var(--warning-bg); border-color: var(--warning); color: var(--text); }
.gc-st--out { background: var(--gold-subtle); border-color: var(--gold-border); color: var(--text); }
.gc-st--done { background: var(--success-bg); border-color: var(--success); color: var(--success); }
.gc input, .gc textarea, .gc select {
  font-size: 16px; font-family: inherit; padding: 9px 11px; border-radius: 9px;
  border: 1px solid var(--border); background: var(--bg); color: var(--text); width: 100%; min-width: 0;
}
.gc input[type="checkbox"] { width: 18px; height: 18px; }
.gc-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 13px; }
.gc-f { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.gc-l { font-size: 12.5px; font-weight: 700; color: var(--muted); }
.gc-item { display: grid; grid-template-columns: 24px minmax(0, 1fr) 92px 92px minmax(0, .6fr) 32px; gap: 8px; align-items: center; margin-bottom: 8px; }
.gc-note { margin-bottom: 12px; padding: 10px 13px; border-radius: 9px; background: var(--warning-bg); border: 1px solid var(--warning); font-size: 13.5px; font-weight: 600; line-height: 1.5; }
.gc-code-hint { grid-column: 2 / -1; margin-top: -3px; }
.gc-item-n { color: var(--muted); font-size: 13px; text-align: right; }
.gc-x { background: none; border: none; color: var(--muted); font-size: 20px; cursor: pointer; line-height: 1; }
.gc-code { font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; }
.gc-stone { display: grid; grid-template-columns: 24px 150px minmax(0, 1fr) 32px; gap: 8px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: 14px; }
.gc-stone-n { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.gc-pick { margin-bottom: 12px; display: flex; flex-direction: column; gap: 8px; }
.gc-found { border: 1px solid var(--border); border-radius: 10px; max-height: 330px; overflow-y: auto; }
.gc-found button { width: 100%; background: none; border: none; border-bottom: 1px solid var(--border); font-family: inherit; color: var(--text); cursor: pointer; text-align: left; }
.gc-found-all { padding: 11px 13px; font-size: 13.5px; font-weight: 700; color: var(--gold-dark) !important; }
.gc-found-row { display: grid; grid-template-columns: 150px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 11px 13px; font-size: 14px; }
.gc-found-row:hover:not(:disabled) { background: var(--surface-alt) !important; }
.gc-found-row:disabled { cursor: default; opacity: .7; }
.gc-found-row:last-child { border-bottom: none !important; }
.gc-sheet { padding: 3px 10px; border: 2px solid var(--text); border-radius: 7px; font-size: 14px; font-weight: 800; white-space: nowrap; }
.gc-next { border-color: var(--gold-border); background: var(--gold-subtle); }
.gc-stamp { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; margin-bottom: 9px; }
.gc-stamp input { width: 190px; }
.gc-sheet-lines { margin-top: 12px; border-top: 1px solid var(--border); }
.gc-mark { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 9px 0; border-bottom: 1px solid var(--border); font-size: 14px; }
.gc-mark-n { color: var(--muted); font-size: 13px; text-align: right; }
.gc-marks { display: flex; gap: 7px; align-items: flex-end; }
.gc-marks input { width: 92px; padding: 7px 9px; }
.gc-chip { padding: 8px 6px; width: 122px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font-family: inherit; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.gc-chip:disabled { opacity: .5; cursor: default; }
.gc-chip--on { background: var(--success-bg); border-color: var(--success); color: var(--success); }
.gc-chip--broken.gc-chip--on, .gc-chip--missing.gc-chip--on { background: var(--danger-bg); border-color: var(--danger); color: var(--danger); }
.gc-rowwrap { display: flex; align-items: center; border-bottom: 1px solid var(--border); }
.gc-rowwrap:last-child { border-bottom: none; }
.gc-rowwrap .gc-row { flex: 1 1 auto; min-width: 0; border-bottom: none; }
.gc-rowwrap .gc-btn { margin-right: 14px; flex: 0 0 auto; }
.gc-scroll { overflow-x: auto; }
.gc-t { width: 100%; border-collapse: collapse; font-size: 14px; }
.gc-t th { text-align: right; font-size: 12px; color: var(--muted); font-weight: 700; padding: 6px 8px; white-space: nowrap; }
.gc-t td { text-align: right; padding: 8px; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
.gc-t th:first-child, .gc-t td:first-child { text-align: left; min-width: 150px; }
.gc-t input { width: 78px; text-align: right; padding: 7px 8px; }
.gc-err { padding: 10px 13px; border-radius: 9px; background: var(--danger-bg); border: 1px solid var(--danger); color: var(--danger); font-size: 13.5px; font-weight: 600; }
.gc-warn { padding: 10px 13px; border-radius: 9px; background: var(--warning-bg); border: 1px solid var(--warning); font-size: 13.5px; line-height: 1.5; }
.gc-hint { font-size: 13px; color: var(--muted); line-height: 1.55; }
.gc-line { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; padding: 9px 0; border-top: 1px solid var(--border); font-size: 13.5px; }
.gc-line:first-of-type { border-top: none; }
.gc-shots { display: flex; gap: 8px; flex-wrap: wrap; width: 100%; }
.gc-shots img { width: 92px; height: 92px; object-fit: cover; border-radius: 8px; border: 1px solid var(--border); display: block; }
@media (max-width: 700px) {
  .gc-mark { grid-template-columns: 20px minmax(0, 1fr); }
  .gc-marks { grid-column: 1 / -1; }
  .gc-marks > * { flex: 1 1 0; min-width: 0; padding-left: 6px; padding-right: 6px; }
  .gc-marks > label { padding: 0; }
  .gc-marks input { width: 100%; }
  .gc-rowwrap { flex-wrap: wrap; }
  .gc-rowwrap .gc-row { flex-basis: 100%; }
  .gc-rowwrap .gc-btn { margin: 0 16px 13px; }
  .gc-row { grid-template-columns: minmax(0, 1fr) auto; }
  .gc-row .gc-no { grid-column: 1 / -1; }
  .gc-item { grid-template-columns: 20px minmax(0, 1fr) 72px 72px 26px; }
  .gc-stone { grid-template-columns: 20px minmax(0, 1fr) 26px; }
  .gc-stone .gc-stone-n { grid-column: 2; grid-row: 2; }
  .gc-stone .gc-x { grid-column: 3; grid-row: 1 / 3; }
  .gc-found-row { grid-template-columns: minmax(0, 1fr) auto; }
  .gc-found-row .gc-stone-n { grid-column: 1; grid-row: 2; }
  .gc-item .gc-size { grid-column: 2 / 5; grid-row: 2; }
  .gc-item .gc-code-hint { grid-row: 3; }
}
`}</style>
  );
}
