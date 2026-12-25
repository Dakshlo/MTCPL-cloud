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
  background: var(--bg);
}

.gt-top {
  flex: 0 0 auto;
  display: flex; align-items: center; gap: 10px;
  padding: 10px 14px 10px 22px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.gt-title { font-size: 15px; font-weight: 800; letter-spacing: .01em; }
.gt-sub { font-size: 11px; color: var(--muted); margin-top: 1px; }
.gt-gap { flex: 1 1 auto; }

.gt-pill {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 5px 11px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--bg);
  font-size: 12px; font-weight: 700; color: var(--text);
  cursor: pointer; text-decoration: none;
}
.gt-pill--warn { border-color: var(--gold); color: var(--gold-dark); }
.gt-pill--on { background: var(--gold-dark); border-color: var(--gold-dark); color: #fff; }

.gt-icon {
  width: 34px; height: 34px; flex: 0 0 auto;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 9px; border: 1px solid var(--border);
  background: var(--bg); color: var(--text);
  font-size: 15px; cursor: pointer; text-decoration: none;
}

/* ── The feed: the ONLY thing that scrolls ─────────────────────── */
.gt-feed {
  flex: 1 1 auto; min-height: 0;
  overflow-y: auto; -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding: 14px 14px 18px;
  display: flex; flex-direction: column; gap: 9px;
}

.gt-day {
  align-self: center;
  margin: 8px 0 3px;
  padding: 3px 12px; border-radius: 999px;
  background: var(--surface); border: 1px solid var(--border);
  font-size: 11px; font-weight: 700; color: var(--muted);
  letter-spacing: .03em; text-transform: uppercase;
}

.gt-row { display: flex; }
.gt-row--out { justify-content: flex-end; }
.gt-row--in { justify-content: flex-start; }

.gt-bub {
  max-width: min(560px, 86%);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 9px 11px 7px;
  background: var(--surface);
  position: relative;
}
/* Outward is the company's own voice, so it takes the warm side and
   the right edge; inward is somebody else's paper arriving. */
.gt-row--out .gt-bub {
  border-bottom-right-radius: 4px;
  background: color-mix(in srgb, var(--gold-dark) 9%, var(--surface));
  border-color: color-mix(in srgb, var(--gold-dark) 32%, var(--border));
}
.gt-row--in .gt-bub {
  border-bottom-left-radius: 4px;
  background: color-mix(in srgb, var(--success) 8%, var(--surface));
  border-color: color-mix(in srgb, var(--success) 30%, var(--border));
}

.gt-bub-head { display: flex; align-items: baseline; gap: 7px; flex-wrap: wrap; }
.gt-arrow { font-size: 12px; font-weight: 800; }
.gt-row--out .gt-arrow { color: var(--gold-dark); }
.gt-row--in .gt-arrow { color: var(--success); }
.gt-party { font-size: 14px; font-weight: 800; }
.gt-meta { font-size: 11px; color: var(--muted); }

.gt-items { margin: 6px 0 2px; display: flex; flex-direction: column; gap: 2px; }
.gt-item { display: flex; gap: 8px; font-size: 13px; line-height: 1.45; }
.gt-item-q {
  flex: 0 0 auto; min-width: 54px; text-align: right;
  font-weight: 700; font-variant-numeric: tabular-nums; color: var(--text);
}
.gt-item-n { flex: 1 1 auto; }
.gt-item-r { color: var(--muted); font-size: 12px; }

.gt-note {
  margin-top: 5px; font-size: 12.5px; color: var(--muted);
  white-space: pre-wrap; word-break: break-word;
}

.gt-shots { display: flex; gap: 6px; margin-top: 7px; flex-wrap: wrap; }
.gt-shot {
  width: 62px; height: 62px; border-radius: 8px;
  border: 1px solid var(--border); object-fit: cover;
  cursor: zoom-in; background: var(--bg);
}

.gt-foot {
  display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap;
  gap: 2px 13px; margin-top: 5px;
  font-size: 12px; color: var(--muted);
}
.gt-act {
  background: none; border: none; padding: 5px 2px; cursor: pointer;
  color: var(--gold-dark); font-size: 12.5px; font-weight: 700; text-decoration: none;
}
.gt-act:disabled { opacity: .5; }
.gt-clock { font-size: 12px; font-weight: 700; }
.gt-prob {
  margin-top: 7px; padding: 7px 10px; border-radius: 9px;
  background: var(--warning-bg); border: 1px solid var(--warning);
  font-size: 12.5px; font-weight: 600; line-height: 1.5;
}

/* ── The composer, pinned ──────────────────────────────────────── */
.gt-bar {
  flex: 0 0 auto;
  display: flex; gap: 9px;
  padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--border);
  background: var(--surface);
}
.gt-go {
  flex: 1 1 0; min-width: 0;
  display: flex; align-items: center; justify-content: center; gap: 7px;
  padding: 20px 10px; border-radius: 14px;
  border: 1px solid var(--border);
  font-size: 20px; font-weight: 800; cursor: pointer;
  background: var(--bg); color: var(--text);
}
/* Solid, and different colours: he knows which one it is before he has
   read the word. Fixed inks, because white must stay readable on both
   in the dark theme too. */
.gt-go--out, .gt-send--out { background: #8a5f14; border-color: #8a5f14; color: #fff; }
.gt-go--in, .gt-send--in { background: #15703a; border-color: #15703a; color: #fff; }

.gt-tile {
  border: 2px dashed var(--border); border-radius: 14px; background: var(--bg);
}
.gt-tile--on { border-style: solid; border-color: var(--success); }
.gt-tile-go {
  width: 100%; min-height: 104px; padding: 16px;
  display: flex; align-items: center; gap: 14px;
  background: none; border: none; cursor: pointer; color: var(--text);
  font-size: 19px; font-weight: 800; text-align: left;
}
.gt-tile--on .gt-tile-go { min-height: 62px; padding-bottom: 8px; }
.gt-tile-i { font-size: 32px; line-height: 1; }
.gt-tile--on .gt-tile-i { color: var(--success); font-size: 24px; }
.gt-tile-more { margin-left: auto; font-size: 13px; font-weight: 700; color: var(--muted); }
.gt-tile-shots { padding: 0 16px 14px; margin: 0; gap: 12px; }
.gt-thumb { position: relative; display: inline-flex; }
.gt-thumb .gt-shot { width: 84px; height: 84px; cursor: default; }
.gt-thumb button {
  position: absolute; top: -9px; right: -9px; width: 30px; height: 30px;
  border-radius: 50%; border: 2px solid var(--surface); background: var(--danger); color: #fff;
  font-size: 17px; line-height: 1; cursor: pointer;
}
.gt-score { display: flex; gap: 14px; margin-top: 8px; font-size: 21px; font-weight: 800; }
.gt-score-ok { color: var(--success); }
.gt-score-no { color: var(--danger); }
.gt-slip-img { width: 100%; max-height: 260px; object-fit: contain; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); display: block; }
.gt-opts { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.gt-stone { display: flex; align-items: center; gap: 12px; padding: 9px 0; border-bottom: 1px solid var(--border); font-size: 15px; }
.gt-stone b { flex: 1 1 auto; font-variant-numeric: tabular-nums; }
.gt-stone label { display: flex; align-items: center; gap: 6px; font-size: 13.5px; }
.gt-stone input[type="checkbox"] { width: 20px; height: 20px; margin: 0; }
.gt-find { border: 1px solid var(--border); border-radius: 10px; max-height: 240px; overflow-y: auto; }
.gt-find button { display: block; width: 100%; text-align: left; padding: 11px 12px; background: none; border: none; border-bottom: 1px solid var(--border); color: var(--text); font-family: inherit; font-size: 14px; cursor: pointer; }
.gt-qr {
  align-self: flex-start; padding: 7px 13px; border-radius: 999px;
  background: var(--success-bg); color: var(--success); font-weight: 800; font-size: 14px;
}
.gt-sent {
  position: fixed; left: 50%; bottom: 110px; transform: translateX(-50%); z-index: 350;
  padding: 13px 24px; border-radius: 999px; background: #15703a; color: #fff;
  font-size: 17px; font-weight: 800; box-shadow: var(--shadow-lg); white-space: nowrap;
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
.gt-sheet-title { font-size: 15px; font-weight: 800; }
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
.gt-l { font-size: 11px; font-weight: 800; color: var(--muted); letter-spacing: .05em; text-transform: uppercase; }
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
.gt-hint { font-size: 12px; color: var(--muted); line-height: 1.5; }

.gt-empty {
  margin: auto; text-align: center; max-width: 340px;
  display: flex; flex-direction: column; gap: 9px; align-items: center;
  color: var(--muted);
}
.gt-empty-h { font-size: 16px; font-weight: 800; color: var(--text); }
.gt-empty-p { font-size: 13px; line-height: 1.6; }

.gt-more {
  align-self: center; margin: 4px 0 2px;
  padding: 7px 15px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--surface);
  font-size: 12.5px; font-weight: 700; cursor: pointer; color: var(--text);
}

.gt-lightbox {
  position: fixed; inset: 0; z-index: 500;
  background: rgba(0,0,0,.88);
  display: flex; align-items: center; justify-content: center;
  padding: 16px; cursor: zoom-out;
}
.gt-lightbox img { max-width: 100%; max-height: 100%; object-fit: contain; }

@media (max-width: 760px) {
  .gt-top { padding-left: 24px; }
  .gt-feed { padding: 11px 11px 16px; }
  .gt-bub { max-width: 90%; }
  .gt-line { grid-template-columns: 1fr 64px 56px 26px; }
}
`}</style>
  );
}
