/**
 * The gate register's own stylesheet (mig 250).
 *
 * Daksh, Dec 2026: "more convenient will be whatsapp, person will just
 * open whatsapp and message. but if you can setup something really good
 * on app where we will setup shortcut to his homescreen and he will
 * open it can operate like whatsapp on portal."
 *
 * So it is built as a chat: a feed that scrolls, day separators, the
 * crossing as a bubble, and a composer pinned to the bottom. Outward on
 * the right the way your own messages sit on the right; inward on the
 * left.
 *
 * Two hard-won rules from the phone Inventory screen are baked in here:
 *
 *  - ONLY the feed scrolls. The header and the composer are fixed, so
 *    the two things a man needs are never scrolled off.
 *  - Every input is 16px. Mobile Safari zooms the whole page in when it
 *    focuses a field under 16px and does not zoom back out, which is
 *    exactly the "after using it all looks zoomed in" complaint.
 *
 * The focus-mode block (gate-focus) is the same mechanism the notepad
 * uses to fold the department menu into a rail — see notes-styles.tsx,
 * where it was written first. A man at a gate on a phone needs the
 * screen, and the drawer is still one press away.
 */
export function GateStyles() {
  return (
    <style>{`
/*
 * The chat has to end where the window ends, or the composer sits
 * below the fold and the two buttons the whole screen is FOR are
 * unreachable. .main-shell is min-height:100vh and .page-content is
 * flex:1, so a 100dvh child simply overflows past the topbar. Cap the
 * shell instead and let the gate take what is left.
 */
.main-shell:has(.gt) { height: 100dvh; min-height: 0; overflow: hidden; }
.page-content:has(> .gt) {
  max-width: none; padding: 0; gap: 0;
  flex: 1 1 auto; min-height: 0;
}

/*
 * Desktop only. The focus rail exists to reclaim the 240px sidebar on
 * a laptop; on a phone the sidebar is ALREADY a drawer behind the
 * topbar's own hamburger, and overriding that put a fixed 15px rail
 * down the middle-left of the screen, on top of the inward bubbles.
 */
@media (min-width: 761px) {
  .app-shell.gate-focus { grid-template-columns: 1fr; --content-left: 0px; }
  .app-shell.gate-focus .sidebar {
    position: fixed; top: 0; bottom: 0; left: 0; z-index: 300;
    width: var(--sidebar-width);
    transform: translateX(-100%);
    transition: transform .22s ease;
  }
  .app-shell.gate-focus .sidebar.sidebar-mobile-open { transform: translateX(0); }
  .app-shell.gate-focus .hamburger-btn {
    display: flex; align-items: center; justify-content: center;
    position: fixed; left: 0; top: 50%; transform: translateY(-50%);
    z-index: 301;
    width: 15px; height: 86px; padding: 0;
    border: 1px solid var(--border); border-left: none;
    border-radius: 0 7px 7px 0;
    background: var(--sidebar-bg); color: var(--gold);
    line-height: 1; cursor: pointer;
    transition: width .15s ease;
    font-size: 0;
  }
  .app-shell.gate-focus .hamburger-btn:hover { width: 21px; }
  .app-shell.gate-focus .hamburger-btn::after { content: "›"; font-size: 15px; font-weight: 700; }
  .app-shell.gate-focus .sidebar.sidebar-mobile-open ~ .hamburger-btn::after { content: "‹"; }
  .app-shell.gate-focus .hamburger-btn[aria-expanded="true"]::after { content: "‹"; }
  .app-shell.gate-focus .sidebar-backdrop {
    display: block; position: fixed; inset: 0;
    background: rgba(0,0,0,0.45); z-index: 290;
  }
}

/* ── The room ──────────────────────────────────────────────────── */
.gt {
  display: flex; flex-direction: column;
  height: 100%; min-height: 0;
  background: var(--bg); color: var(--text);
  /* Fixed inks: white must stay readable on both in the dark too. */
  --out: #8a5f14; --in: #15703a;
}
.gt, .gt * { scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.gt button { font-family: inherit; }
.gt button:focus-visible, .gt a:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
.gt-gap { flex: 1 1 auto; }

.gt-top {
  flex: 0 0 auto;
  display: flex; align-items: center; gap: 18px;
  padding: 12px 18px 12px 26px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.gt-title { margin: 0; font-size: 18px; font-weight: 800; letter-spacing: -.01em; white-space: nowrap; }
.gt-tabs { display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: var(--bg); border: 1px solid var(--border); }
.gt-tab {
  display: inline-flex; align-items: center; gap: 7px;
  padding: 7px 13px; border: none; border-radius: 7px; background: none;
  font-size: 13.5px; font-weight: 700; color: var(--muted); cursor: pointer; white-space: nowrap;
}
.gt-tab--on { background: var(--surface); color: var(--text); box-shadow: var(--shadow); }
.gt-n {
  min-width: 20px; padding: 1px 6px; border-radius: 999px; text-align: center;
  font-size: 11.5px; font-weight: 800; font-variant-numeric: tabular-nums;
  background: var(--border-light); color: var(--text);
}
.gt-n--check { background: #b45309; color: #fff; }
.gt-links { display: flex; gap: 8px; margin-left: auto; }
.gt-top-go { display: flex; gap: 8px; }
.gt-top-go .gt-go { padding: 8px 16px; border-radius: 10px; gap: 7px; font-size: 14px; }
.gt-top-go .gt-go small { display: none; }
.gt-top-go .gt-go svg { width: 18px; height: 18px; }

.gt-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  padding: 8px 14px; border-radius: 10px; min-height: 38px;
  border: 1px solid var(--border); background: var(--surface); color: var(--text);
  font-size: 13.5px; font-weight: 700; cursor: pointer; text-decoration: none; white-space: nowrap;
}
.gt-btn:hover { background: var(--surface-alt); }
.gt-btn--main { background: var(--out); border-color: var(--out); color: #fff; }
.gt-btn--main:hover { background: var(--out); filter: brightness(1.08); }
.gt-btn:disabled { opacity: .55; cursor: default; }
.gt-pill {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 13px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--surface);
  font-size: 13px; font-weight: 700; color: var(--text);
  cursor: pointer; text-decoration: none;
}
.gt-icon {
  width: 38px; height: 38px; flex: 0 0 auto;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 10px; border: 1px solid var(--border);
  background: var(--surface); color: var(--text);
  font-size: 16px; cursor: pointer; text-decoration: none;
}
.gt-act {
  background: none; border: none; padding: 8px 4px; cursor: pointer;
  color: var(--gold-dark); font-size: 13.5px; font-weight: 700; text-decoration: none;
}
.gt-act--red { color: var(--danger); }
.gt-act:disabled { opacity: .5; }

/* ── The list, and the entry beside it ─────────────────────────── */
.gt-room { flex: 1 1 auto; min-height: 0; display: flex; }
.gt-feed {
  flex: 1 1 0; min-width: 0; min-height: 0;
  overflow-y: auto; -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding: 0 18px 24px 26px;
  display: flex; flex-direction: column;
}
.gt-day {
  position: sticky; top: 0; z-index: 2;
  padding: 16px 2px 8px; background: var(--bg);
  font-size: 13px; font-weight: 800; color: var(--muted);
}

.gt-dir {
  flex: 0 0 auto; width: 40px; height: 40px; border-radius: 11px;
  display: inline-flex; align-items: center; justify-content: center; color: #fff;
}
.gt-dir--out { background: var(--out); }
.gt-dir--in { background: var(--in); }

.gt-line-row {
  flex: 0 0 auto;
  display: flex; align-items: center; gap: 14px; width: 100%;
  padding: 11px 12px; margin-bottom: 7px; text-align: left; cursor: pointer;
  border: 1px solid var(--border); border-radius: 13px;
  background: var(--surface); color: var(--text);
}
.gt-line-row:hover { border-color: var(--gold-border); }
.gt-line-row--on { border-color: var(--gold); box-shadow: inset 0 0 0 1px var(--gold); }
.gt-line-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.gt-line-top { display: flex; align-items: center; gap: 9px; min-width: 0; }
.gt-line-party { font-size: 15px; font-weight: 800; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gt-line-sub { font-size: 13px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gt-line-time { flex: 0 0 auto; font-size: 13px; font-weight: 700; color: var(--muted); font-variant-numeric: tabular-nums; }
.gt-line-pic {
  position: relative; flex: 0 0 auto; width: 48px; height: 48px; border-radius: 9px; overflow: hidden;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--bg); color: var(--muted-light);
}
.gt-line-pic img { width: 100%; height: 100%; object-fit: cover; }
.gt-line-pic span {
  position: absolute; right: 3px; bottom: 3px; padding: 0 5px; border-radius: 5px;
  background: rgba(0,0,0,.62); color: #fff; font-size: 11px; font-weight: 800;
}

.gt-chip {
  flex: 0 0 auto; padding: 2px 9px; border-radius: 999px;
  font-size: 12px; font-weight: 700; white-space: nowrap;
}
.gt-chip--warn { background: #b45309; color: #fff; }
.gt-chip--gold { background: var(--gold-subtle); color: color-mix(in srgb, var(--gold-dark) 60%, var(--text)); }
.gt-chip--ok { background: var(--success-bg); color: color-mix(in srgb, var(--success) 60%, var(--text)); }
.gt-chip--mute { background: var(--border-light); color: var(--muted); }

.gt-side {
  flex: 0 0 clamp(400px, 38%, 620px); min-height: 0;
  display: flex; flex-direction: column;
  border-left: 1px solid var(--border); background: var(--surface);
}
.gt-shade { display: none; }
.gt-d-head { flex: 0 0 auto; display: flex; align-items: center; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--border); }
.gt-d-close { display: none; }
.gt-d-title { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.gt-d-title b { font-size: 16.5px; font-weight: 800; overflow-wrap: anywhere; line-height: 1.3; }
.gt-d-title span { font-size: 12.5px; color: var(--muted); }
.gt-d-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 16px 18px 22px; display: flex; flex-direction: column; gap: 18px; }
.gt-d-body h3 { margin: 0 0 6px; font-size: 13px; font-weight: 800; color: var(--muted); }
.gt-d-warn { padding: 13px 15px; border-radius: 12px; background: var(--warning-bg); border: 1px solid var(--warning); }
.gt-d-warn-t { display: flex; align-items: center; gap: 8px; font-size: 14.5px; font-weight: 800; }
.gt-d-warn ul { margin: 7px 0 12px; padding-left: 26px; font-size: 13.5px; line-height: 1.55; }
.gt-d-btns { display: flex; gap: 8px; flex-wrap: wrap; }
.gt-d-pic {
  position: relative; display: block; width: 100%; height: min(44vh, 400px); padding: 0;
  border: 1px solid var(--border); border-radius: 12px; overflow: hidden; background: var(--bg); cursor: zoom-in;
}
.gt-d-pic img { width: 100%; height: 100%; object-fit: contain; display: block; }
.gt-d-pic span { position: absolute; left: 10px; top: 10px; padding: 3px 10px; border-radius: 999px; background: rgba(0,0,0,.62); color: #fff; font-size: 12px; font-weight: 700; }
.gt-d-strip { display: flex; gap: 8px; margin-top: 9px; flex-wrap: wrap; }
.gt-d-strip button { width: 58px; height: 58px; padding: 0; border-radius: 9px; overflow: hidden; border: 2px solid transparent; background: var(--bg); cursor: pointer; }
.gt-d-strip button.on { border-color: var(--gold); }
.gt-d-strip img { width: 100%; height: 100%; object-fit: cover; display: block; }
.gt-d-none { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 26px; border-radius: 12px; border: 1px dashed var(--border); color: var(--muted); font-size: 13.5px; }
.gt-d-items > div { display: flex; gap: 14px; align-items: baseline; padding: 9px 0; border-bottom: 1px solid var(--border-light); font-size: 14px; }
.gt-d-items > div:last-child { border-bottom: none; }
.gt-d-items b { flex: 0 0 132px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.gt-d-items small { font-size: 13px; color: var(--muted); }
.gt-d-doubt { color: color-mix(in srgb, var(--warning) 70%, var(--text)); }
.gt-d-facts { margin: 0; }
.gt-d-facts > div { display: flex; gap: 14px; padding: 6px 0; font-size: 14px; }
.gt-d-facts dt { flex: 0 0 132px; color: var(--muted); }
.gt-d-facts dd { margin: 0; min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.gt-d-foot { flex: 0 0 auto; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 12px 18px calc(12px + env(safe-area-inset-bottom)); border-top: 1px solid var(--border); }

/* ── The gate keeper's card ────────────────────────────────────── */
.gt-kc {
  flex: 0 0 auto; margin-bottom: 10px; padding: 13px;
  border: 1px solid var(--border); border-radius: 16px; background: var(--surface);
}
.gt-kc-head { display: flex; align-items: center; gap: 13px; }
.gt-kc .gt-dir { width: 46px; height: 46px; border-radius: 13px; }
.gt-kc-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.gt-kc-time { font-size: 18px; font-weight: 800; font-variant-numeric: tabular-nums; }
.gt-kc-party { font-size: 13.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gt-kc-foot { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; margin-top: 12px; }
.gt-kc-foot .gt-act { padding: 12px 6px; }
.gt-score { flex: 0 0 auto; display: flex; gap: 14px; font-size: 25px; font-weight: 800; font-variant-numeric: tabular-nums; }
.gt-score-ok { color: var(--success); }
.gt-score-no { color: var(--danger); }
.gt-dots { display: inline-flex; gap: 5px; }
.gt-dots i { width: 8px; height: 8px; border-radius: 50%; background: var(--muted-light); animation: gt-dot 1.1s ease-in-out infinite; }
.gt-dots i:nth-child(2) { animation-delay: .18s; }
.gt-dots i:nth-child(3) { animation-delay: .36s; }
@keyframes gt-dot { 0%, 70%, 100% { opacity: .3; } 35% { opacity: 1; } }

.gt-shots { display: flex; gap: 8px; flex-wrap: wrap; }
.gt-shot { width: 76px; height: 76px; border-radius: 11px; border: 1px solid var(--border); object-fit: cover; cursor: zoom-in; background: var(--bg); }

/* ── Exit and Entry ────────────────────────────────────────────── */
.gt-bar {
  flex: 0 0 auto;
  display: flex; gap: 11px;
  padding: 12px 14px calc(12px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--border);
  background: var(--surface);
}
.gt-bar .gt-go { flex: 1 1 0; }
.gt-go {
  min-width: 0;
  display: flex; align-items: center; justify-content: center; gap: 13px;
  padding: 15px 10px; border-radius: 16px; border: none;
  font-size: 21px; cursor: pointer; color: #fff; text-align: left;
}
.gt-go span { display: flex; flex-direction: column; line-height: 1.15; }
.gt-go b { font-weight: 800; }
.gt-go small { font-size: 14px; font-weight: 600; opacity: .9; }
.gt-go:active, .gt-send:active { filter: brightness(.92); }
.gt-go--out, .gt-send--out { background: var(--out); color: #fff; }
.gt-go--in, .gt .gt-send--in { background: var(--in); color: #fff; }

.gt-tiles { display: grid; grid-template-columns: 1fr; gap: 12px; }
.gt-tiles--two { grid-template-columns: 1fr 1fr; }
/* The step that is waiting for him. */
.gt-tiles .gt-tile:not(.gt-tile--on) { border-color: var(--gold); }
.gt-tile {
  position: relative; height: min(230px, 38dvh); border-radius: 16px; overflow: hidden;
  border: 2px dashed var(--border); background: var(--bg);
}
.gt-tile--on { border: 2px solid var(--in); }
.gt-tile > img { width: 100%; height: 100%; object-fit: cover; display: block; }
.gt-tile-go {
  width: 100%; height: 100%; padding: 12px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
  background: none; border: none; cursor: pointer; color: var(--text); text-align: center;
}
.gt-tile-i { width: 66px; height: 66px; margin-bottom: 9px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--surface); color: var(--gold-dark); border: 1px solid var(--border); }
.gt-tile-go b { font-size: 18px; font-weight: 800; }
.gt-tile-go > span:last-child { font-size: 14px; color: var(--muted); }
.gt-tile-x, .gt-tile-add, .gt-tile-ok { position: absolute; display: inline-flex; align-items: center; justify-content: center; gap: 5px; border: none; color: #fff; font-weight: 800; }
.gt-tile-x { top: 8px; right: 8px; width: 44px; height: 44px; border-radius: 50%; background: rgba(0,0,0,.62); cursor: pointer; }
.gt-tile-ok { top: 8px; left: 8px; min-width: 30px; height: 30px; padding: 0 7px; border-radius: 999px; background: #15703a; font-size: 14px; }
.gt-tile-add { left: 8px; right: 8px; bottom: 8px; height: 42px; border-radius: 11px; background: rgba(0,0,0,.62); font-size: 14.5px; cursor: pointer; }

.gt-sheet .gt-shots > a { flex: 1 1 100%; }
.gt-slip-img { width: 100%; max-height: 320px; object-fit: contain; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); display: block; }
.gt-prob {
  padding: 10px 13px; border-radius: 10px;
  background: var(--warning-bg); border: 1px solid var(--warning);
  font-size: 13.5px; font-weight: 600; line-height: 1.5;
}
.gt-item-r { color: var(--muted); font-size: 13px; }
.gt-opts { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.gt-stone { display: flex; align-items: center; gap: 12px; padding: 9px 0; border-bottom: 1px solid var(--border); font-size: 15px; }
.gt-stone b { flex: 1 1 auto; font-variant-numeric: tabular-nums; }
.gt-stone label { display: flex; align-items: center; gap: 6px; font-size: 13.5px; }
.gt-stone input[type="checkbox"] { width: 20px; height: 20px; margin: 0; }
.gt-find { border: 1px solid var(--border); border-radius: 10px; max-height: 240px; overflow-y: auto; }
.gt-find button { display: block; width: 100%; text-align: left; padding: 11px 12px; background: none; border: none; border-bottom: 1px solid var(--border); color: var(--text); font-family: inherit; font-size: 14px; cursor: pointer; }
.gt-qr {
  align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 999px;
  background: var(--success-bg); color: var(--success); font-weight: 800; font-size: 14.5px;
}
.gt-sent {
  position: fixed; left: 50%; bottom: 118px; transform: translateX(-50%); z-index: 350;
  display: flex; align-items: center; gap: 9px;
  padding: 14px 26px; border-radius: 999px; background: #15703a; color: #fff;
  font-size: 18px; font-weight: 800; box-shadow: var(--shadow-lg); white-space: nowrap;
}

/* ── The sheet ─────────────────────────────────────────────────── */
.gt-scrim {
  position: fixed; inset: 0; z-index: 400;
  background: rgba(0,0,0,.5);
  display: flex; align-items: flex-end; justify-content: center;
}
.gt-sheet {
  width: min(620px, 100%);
  max-height: 92dvh;
  display: flex; flex-direction: column;
  background: var(--surface);
  border: 1px solid var(--border); border-bottom: none;
  border-radius: 16px 16px 0 0;
  overflow: hidden;
  box-shadow: var(--shadow-lg);
}
.gt-sheet-top {
  flex: 0 0 auto;
  display: flex; align-items: center; gap: 10px;
  padding: 13px 16px; border-bottom: 1px solid var(--border);
}
.gt-sheet-title { font-size: 18px; font-weight: 800; }
.gt-sheet-title small { margin-left: 5px; font-size: 14.5px; font-weight: 600; color: var(--muted); }
.gt-sheet-body {
  flex: 1 1 auto; min-height: 0; overflow-y: auto;
  padding: 14px 16px 18px;
  display: flex; flex-direction: column; gap: 13px;
}
.gt-sheet-foot {
  flex: 0 0 auto;
  display: flex; gap: 9px; align-items: center;
  padding: 11px 16px calc(11px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--border);
}

.gt-f { display: flex; flex-direction: column; gap: 5px; }
.gt-l { font-size: 13px; font-weight: 700; color: var(--muted); }
/* 16px is not a taste — anything smaller makes mobile Safari zoom the
   page in on focus and never zoom back. */
.gt input, .gt textarea, .gt select,
.gt-sheet input, .gt-sheet textarea, .gt-sheet select {
  font-size: 16px; font-family: inherit;
  padding: 10px 11px; border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--bg); color: var(--text);
  width: 100%;
}
.gt-sheet textarea { resize: vertical; min-height: 64px; }

.gt-lines { display: flex; flex-direction: column; gap: 7px; }
.gt-line { display: grid; grid-template-columns: 1fr 74px 64px 28px; gap: 6px; align-items: center; }
.gt-line-x {
  background: none; border: none; cursor: pointer;
  color: var(--muted); font-size: 17px; line-height: 1; padding: 0;
}
.gt-add {
  align-self: flex-start;
  padding: 7px 12px; border-radius: 9px;
  border: 1px dashed var(--border); background: var(--bg);
  font-size: 13px; font-weight: 700; cursor: pointer; color: var(--text);
}

.gt-send {
  flex: 1 1 auto;
  padding: 17px; border-radius: 13px; border: none;
  background: #8a5f14; color: #fff;
  font-size: 18px; font-weight: 800; cursor: pointer;
}
.gt-send:disabled { opacity: .55; cursor: default; }
.gt-err {
  padding: 9px 11px; border-radius: 9px;
  border: 1px solid var(--danger); background: var(--danger-bg);
  color: var(--danger); font-size: 13px;
}
.gt-hint { font-size: 13px; color: var(--muted); line-height: 1.5; }

.gt-empty {
  margin: auto; text-align: center; max-width: 340px;
  display: flex; flex-direction: column; gap: 9px; align-items: center;
  color: var(--muted);
}
.gt-empty-i { width: 72px; height: 72px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--surface); border: 1px solid var(--border); color: var(--gold-dark); }
.gt-empty-h { font-size: 16px; font-weight: 800; color: var(--text); }
.gt-empty-p { font-size: 13px; line-height: 1.6; }

.gt-more {
  align-self: center; margin: 8px 0 2px;
  padding: 10px 20px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--surface);
  font-size: 12.5px; font-weight: 700; cursor: pointer; color: var(--text);
}

.gt-lightbox {
  position: fixed; inset: 0; z-index: 500;
  background: rgba(0,0,0,.88);
  display: flex; align-items: center; justify-content: center;
  padding: 16px; cursor: zoom-out;
}
.gt-lightbox-x { position: absolute; top: calc(14px + env(safe-area-inset-top)); right: 14px; width: 46px; height: 46px; border-radius: 50%; border: none; display: flex; align-items: center; justify-content: center; background: rgba(255,255,255,.16); color: #fff; cursor: pointer; }
.gt-lightbox img { max-width: 100%; max-height: 100%; object-fit: contain; }

/* Wide: the office's buttons sit in the header and forms open centred. */
@media (min-width: 1101px) {
  .gt--office .gt-bar { display: none; }
}
@media (min-width: 761px) {
  .gt-scrim { align-items: center; }
  .gt-sheet { border-radius: 16px; border-bottom: 1px solid var(--border); }
  .gt--keeper .gt-feed > *, .gt--keeper .gt-bar { width: 100%; max-width: 640px; margin-left: auto; margin-right: auto; }
}
/* Narrow: the detail waits until an entry is pressed, then slides over. */
@media (max-width: 1100px) {
  .gt-top { flex-wrap: wrap; gap: 10px 14px; }
  .gt-top-go { display: none; }
  .gt-side { display: none; }
  .gt-side--open { display: flex; position: fixed; top: 0; right: 0; bottom: 0; width: min(520px, 100%); z-index: 380; box-shadow: var(--shadow-lg); border-left: 1px solid var(--border); }
  .gt-shade { display: block; position: fixed; inset: 0; z-index: 379; background: rgba(0,0,0,.45); }
  .gt-d-close { display: inline-flex; }
  /* Nothing is open yet, so nothing is marked as open. */
  .gt-room:not(:has(.gt-side--open)) .gt-line-row--on { border-color: var(--border); box-shadow: none; }
}
@media (max-width: 760px) {
  .gt-top { padding: 10px 12px; }
  .gt-tabs { order: 3; width: 100%; }
  .gt-tab { flex: 1 1 0; justify-content: center; padding: 9px 6px; }
  .gt-feed { padding: 0 12px 16px; }
  /* The name gets the whole width: name, then codes, then time and state. */
  .gt-line-row {
    display: grid; grid-template-columns: 40px auto minmax(0, 1fr) 56px;
    gap: 3px 10px; padding: 11px;
  }
  .gt-line-main, .gt-line-top { display: contents; }
  .gt-line-row .gt-dir { grid-area: 1 / 1 / 4 / 2; }
  .gt-line-party { grid-area: 1 / 2 / 2 / 4; }
  .gt-line-sub { grid-area: 2 / 2 / 3 / 4; }
  .gt-line-time { grid-area: 3 / 2 / 4 / 3; align-self: center; }
  .gt-line-row .gt-chip { grid-area: 3 / 3 / 4 / 4; justify-self: start; }
  .gt-line-pic { grid-area: 1 / 4 / 4 / 5; width: 56px; height: 56px; }
  .gt-d-items b, .gt-d-facts dt { flex-basis: 118px; }
  .gt-side--open { border-left: none; }
  .gt-line { grid-template-columns: 1fr 64px 56px 26px; }
}
@media (prefers-reduced-motion: reduce) {
  .gt-dots i { animation: none; opacity: .7; }
}
`}</style>
  );
}
