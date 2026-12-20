"use client";

/**
 * Notepad — the shell around the writing surface.
 *
 * Left: the tree of pages. Right: the page you are on. That is the
 * whole thing, and the restraint is the point — his father asked for
 * somewhere to write, not an application to learn.
 *
 * ── Saving ────────────────────────────────────────────────────────
 *
 * Nothing is ever saved by pressing a button, because a button is a
 * thing you can forget. Typing stops for 900ms and the page saves. It
 * also saves when you click away from it, and BEFORE it lets you open
 * another page — switching pages while a save is in flight is the one
 * way a notebook silently eats a paragraph, so the switch waits.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MIN_LOCK_LENGTH,
  REPEATS, REPEAT_LABELS, UNTITLED, childrenOf, chipLabel, instantToDay,
  instantToTime, isOverdue, newBlock, parseBlocks, todayInIndia, trailOf,
  whenLabel,
  type Block, type NoteFont, type NotePrefs, type NoteRow, type NoteSize,
  type Repeat,
} from "@/lib/notes";
import {
  createNoteAction, deleteNoteAction, lockNoteAction, openNoteAction,
  relockNoteAction, removeLockAction, saveNoteAction, saveNotePrefsAction,
  setNoteDueAction, setNoteIconAction, unlockNoteAction,
} from "./actions";
import { BlockEditor } from "./block-editor";
import { NotesStyles } from "./notes-styles";

const SAVE_AFTER_MS = 900;
/** Keystrokes closer together than this join one undo step. */
const COALESCE_MS = 1000;
/** Deep enough to walk back a session, short enough to stay cheap —
 *  a step holds the whole page, so this is the real memory cost. */
const HISTORY_DEPTH = 120;

/** One step back: a page is its title and its blocks together. */
type Snap = { title: string; blocks: Block[] };

/** Enough to label a notebook, few enough to pick from without a
 *  search box. A full emoji picker is a library; this is a row. */
const ICONS = ["📄","📓","🛕","🧱","✂️","🪨","💰","📦","🚚","📐","🔧","📅","⭐","🔥","✅","💡","📞","🧾","🏗️","🙏"];

type Status = "idle" | "dirty" | "saving" | "saved" | "error";

export function NotesClient({
  initialNotes,
  initialPrefs,
  initialOpenId = null,
}: {
  initialNotes: NoteRow[];
  initialPrefs: NotePrefs;
  /** Arrived from a reminder's link: open this page straight away. */
  initialOpenId?: string | null;
}) {
  const [notes, setNotes] = useState<NoteRow[]>(initialNotes);
  const [prefs, setPrefs] = useState<NotePrefs>(initialPrefs);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  /**
   * Narrow screens show ONE pane at a time.
   *
   * The phone is landscape-only in this app, so the screen is about
   * 375px tall. Stacking the page under the tree put the first line of
   * writing below the fold — you had to scroll past the list every
   * time to reach the words. The tree is a drawer here instead, opened
   * from the ☰ in the page's own bar; on a desktop the attribute does
   * nothing and both panes show side by side as before.
   */
  const [treeOpen, setTreeOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([newBlock()]);
  const [status, setStatus] = useState<Status>("idle");
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [iconPickerFor, setIconPickerFor] = useState<string | null>(null);
  const [dueAt, setDueAt] = useState<string | null>(null);
  const [dueHasTime, setDueHasTime] = useState(false);
  const [dueRepeat, setDueRepeat] = useState<Repeat>("none");
  /** When it next goes out. On a repeat this is ahead of dueAt. */
  const [dueNextAt, setDueNextAt] = useState<string | null>(null);
  const [dueOpen, setDueOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /**
   * Locks (mig 246).
   *
   * `lockFor` is the sealed notebook he has knocked on — the main
   * pane shows its password screen instead of a page. `lockDialog`
   * is the one asking him to SET or REMOVE a password on the page he
   * already has open. Separate, because they are different questions
   * and conflating them is how you end up asking for a password you
   * meant to be setting.
   */
  const [lockFor, setLockFor] = useState<string | null>(null);
  const [lockDialog, setLockDialog] = useState<null | "set" | "remove">(null);
  /** Only to re-render the arrows; the stack itself lives in a ref. */
  const [histAt, setHistAt] = useState(0);

  // Refs, not state: the debounce and the flush read these from inside
  // a timer, where a stale closure would save the previous page's text
  // into the current page's row.
  const live = useRef({
    openId: null as string | null, title: "", blocks: [] as Block[],
    prefs: initialPrefs,
  });
  live.current = { openId, title, blocks, prefs };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void> | null>(null);

  /**
   * Undo and redo.
   *
   * Written here rather than left to the browser's own undo, which a
   * block editor breaks: the browser remembers edits to ONE
   * contenteditable, so its undo cannot bring back a line you deleted
   * with Backspace (a different element now) or a heading the "# "
   * shortcut converted, and pressing it after those leaves the page
   * and React's state disagreeing about what is on screen.
   *
   * A step is the title and the blocks together, because they are one
   * page and a save writes both.
   *
   * Typing is coalesced: a snapshot is only taken when a second has
   * passed since the last one, so undo steps back a phrase rather
   * than a letter. Structure changes — a new block, a delete, a type
   * change — always take one, since those are the edits people most
   * want back.
   */
  const hist = useRef({ past: [] as Snap[], future: [] as Snap[], at: 0 });
  const histLast = useRef<Snap | null>(null);
  /** Set while undo/redo is writing, so its own write is not recorded
   *  as a new edit — that would make undo impossible to escape. */
  const applying = useRef(false);

  const resetHistory = useCallback((snap: Snap | null) => {
    hist.current = { past: [], future: [], at: 0 };
    histLast.current = snap;
    setHistAt((v) => v + 1);
  }, []);

  useEffect(() => {
    if (applying.current) { applying.current = false; return; }
    const prev = histLast.current;
    histLast.current = { title, blocks };
    if (!prev) return;                       // first paint of a page
    if (prev.title === title && prev.blocks === blocks) return;

    const h = hist.current;
    const now = Date.now();
    const sameShape =
      prev.blocks.length === blocks.length &&
      prev.blocks.every((b, i) => b.id === blocks[i].id && b.type === blocks[i].type);
    if (!sameShape || now - h.at > COALESCE_MS) {
      h.past.push(prev);
      if (h.past.length > HISTORY_DEPTH) h.past.shift();
      h.future.length = 0;
      setHistAt((v) => v + 1);
    }
    h.at = now;
  }, [title, blocks]);

  const step = useCallback((back: boolean) => {
    const h = hist.current;
    const from = back ? h.past : h.future;
    if (from.length === 0) return;
    const to = back ? h.future : h.past;
    const snap = from.pop() as Snap;
    to.push({ title: live.current.title, blocks: live.current.blocks });
    applying.current = true;
    histLast.current = snap;
    setTitle(snap.title);
    setBlocks(snap.blocks);
    setHistAt((v) => v + 1);
    markDirtyRef.current();
  }, []);
  // markDirty is defined below; the ref keeps `step` out of its
  // dependency list so the arrows do not get a new identity per keystroke.
  const markDirtyRef = useRef<() => void>(() => {});

  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const { openId: id, title: t, blocks: b } = live.current;
    if (!id) return;
    setStatus("saving");
    const p = (async () => {
      const r = await saveNoteAction(id, t, b);
      if (r.ok) {
        setStatus("saved");
        setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, title: t, updated_at: r.savedAt } : n)));
      } else {
        setStatus("error");
        setErr(r.error);
      }
    })();
    saving.current = p;
    await p;
    saving.current = null;
  }, []);

  const markDirty = useCallback(() => {
    setStatus("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, SAVE_AFTER_MS);
  }, [flush]);
  markDirtyRef.current = markDirty;

  // A closed laptop is the commonest way to lose a paragraph.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") void flush(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [flush]);

  // Ctrl/Cmd+S saves now. It does not need to — but a person who has
  // written something important WILL press it, and nothing happening
  // is not an answer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === "s") {
        e.preventDefault();
        void flush();
        return;
      }
      // preventDefault matters as much as the handler: without it the
      // browser runs its own undo on the contenteditable as well, and
      // the two fight over the same line.
      if (k === "z" && !e.shiftKey) { e.preventDefault(); step(true); return; }
      if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); step(false); return; }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flush, step]);

  const open = useCallback(async (id: string) => {
    if (id === live.current.openId) return;
    if (live.current.openId) await flush();   // never switch away from unsaved words
    setBusy(true);
    const r = await openNoteAction(id);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    const freshTitle = r.title === UNTITLED ? "" : r.title;
    const freshBlocks = parseBlocks(r.body);
    // A page's history is its own. Carrying it across would let undo
    // on one page paste the previous page's words into it.
    resetHistory({ title: freshTitle, blocks: freshBlocks });
    setOpenId(id);
    setTreeOpen(false);
    setTitle(freshTitle);
    setIcon(r.icon);
    setDueAt(r.dueAt);
    setDueHasTime(r.dueHasTime);
    setDueRepeat(r.dueRepeat);
    setDueNextAt(r.nextAt);
    setBlocks(freshBlocks);
    setStatus("idle");
    setErr(null);
  }, [flush]);

  /**
   * Arrived from a reminder's link — open that page at once.
   *
   * Runs once and only once. StrictMode mounts a component twice in
   * development, and a second open() would fire a needless fetch and
   * reset the page's undo history under him; the ref makes the second
   * mount a no-op. It deliberately does not depend on `open`, so a
   * later re-render can never re-trigger it.
   */
  const deepLinked = useRef(false);
  useEffect(() => {
    if (!initialOpenId || deepLinked.current) return;
    deepLinked.current = true;
    void open(initialOpenId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenId]);

  const addPage = useCallback(async (parentId: string | null) => {
    if (live.current.openId) await flush();
    setBusy(true);
    const r = await createNoteAction(parentId);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    const row: NoteRow = {
      id: r.id, parent_id: parentId, title: "", icon: null,
      position: Number.MAX_SAFE_INTEGER, updated_at: new Date().toISOString(),
      due_at: null, due_has_time: false, due_repeat: "none",
      has_lock: false, sealed: false,
    };
    setNotes((ns) => [...ns, row]);
    if (parentId) setCollapsed((c) => { const n = new Set(c); n.delete(parentId); return n; });
    const blank = [newBlock()];
    resetHistory({ title: "", blocks: blank });
    setOpenId(r.id);
    setTreeOpen(false);
    setTitle("");
    setIcon(null);
    setDueAt(null);
    setDueHasTime(false);
    setDueRepeat("none");
    setDueNextAt(null);
    setBlocks(blank);
    setStatus("idle");
    // Straight into the title: a new page with the caret nowhere is a
    // page you have to go and click before you can use it.
    setTimeout(() => document.getElementById("nb-title")?.focus(), 30);
  }, [flush]);

  const removePage = useCallback(async (id: string) => {
    const kids = notes.filter((n) => n.parent_id === id).length;
    const row = notes.find((n) => n.id === id);
    const name = row?.title?.trim() || UNTITLED;
    const msg = kids
      ? `Delete "${name}" and the ${kids} page${kids === 1 ? "" : "s"} inside it?\n\nThis cannot be undone.`
      : `Delete "${name}"?\n\nThis cannot be undone.`;
    if (!window.confirm(msg)) return;
    setBusy(true);
    const r = await deleteNoteAction(id);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    const gone = new Set<string>();
    const walk = (p: string) => {
      gone.add(p);
      for (const n of notes) if (n.parent_id === p) walk(n.id);
    };
    walk(id);
    setNotes((ns) => ns.filter((n) => !gone.has(n.id)));
    if (openId && gone.has(openId)) { setOpenId(null); setBlocks([newBlock()]); setTitle(""); }
  }, [notes, openId]);

  const onTitle = (v: string) => {
    setTitle(v);
    setNotes((ns) => ns.map((n) => (n.id === openId ? { ...n, title: v } : n)));
    markDirty();
  };

  const chooseIcon = async (value: string | null) => {
    if (!openId) return;
    setIcon(value);
    setIconPickerFor(null);
    setNotes((ns) => ns.map((n) => (n.id === openId ? { ...n, icon: value } : n)));
    const r = await setNoteIconAction(openId, value);
    if (!r.ok) setErr(r.error);
  };

  // Search narrows the tree to matches AND their parents, so a hit
  // three levels down is still shown where it actually lives.
  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return null;
    const keep = new Set<string>();
    const byId = new Map(notes.map((n) => [n.id, n]));
    for (const n of notes) {
      if ((n.title || UNTITLED).toLowerCase().includes(term)) {
        let cur: NoteRow | undefined = n;
        while (cur && !keep.has(cur.id)) {
          keep.add(cur.id);
          cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
        }
      }
    }
    return keep;
  }, [q, notes]);

  /**
   * Change a display setting.
   *
   * The screen changes at once and the save goes out behind it. A
   * font change that waits on a round trip feels broken, and the worst
   * case if the write fails is that the setting is not there tomorrow
   * — which is not worth making him wait for today. The error still
   * surfaces, so a repeatedly failing save is not silent.
   */
  const setPref = useCallback(async (patch: Partial<NotePrefs>) => {
    const next = { ...live.current.prefs, ...patch };
    setPrefs(next);
    const r = await saveNotePrefsAction(next);
    if (!r.ok) setErr(r.error);
  }, []);

  /**
   * Put a date on this page, or take it off.
   *
   * The tree row is updated too, so the chip beside the name moves at
   * the same moment as the one in the bar — two places showing the
   * same fact must never disagree, least of all about a deadline.
   */
  const chooseDue = useCallback(async (
    day: string | null, time?: string | null, repeat?: Repeat, keepOpen?: boolean,
  ) => {
    const id = live.current.openId;
    if (!id) return;
    const r = await setNoteDueAction(id, day, time ?? null, repeat ?? "none");
    if (!r.ok) { setErr(r.error); return; }
    setDueAt(r.dueAt);
    setDueHasTime(r.hasTime);
    setDueRepeat(r.repeat);
    setDueNextAt(r.nextAt);
    setNotes((ns) => ns.map((x) => (x.id === id
      ? { ...x, due_at: r.dueAt, due_has_time: r.hasTime, due_repeat: r.repeat }
      : x)));
    /**
     * The panel stays open after a date is picked.
     *
     * It used to shut on the quick buttons — one tap for the common
     * case. That was right when a date was all there was; with a time
     * and a rhythm underneath it, shutting on the first tap puts the
     * other two out of reach, which is exactly how I first built it
     * and exactly how it failed. Only clearing closes it; otherwise
     * a click outside does, which is where the hand is going anyway.
     */
    if (!keepOpen || !day) setDueOpen(false);
  }, []);

  /* ── Locks ─────────────────────────────────────────────────────
   *
   * Every one of these hands the whole tree back from the server
   * rather than patching the rows here. Working out in the browser
   * which pages a password has just revealed or hidden would be a
   * second implementation of the rule that decides what he may read,
   * and the two would eventually disagree. There is one.
   */

  /** Knock on a sealed notebook: the password screen, not the page. */
  const knock = useCallback((id: string) => {
    setLockFor(id);
    setTreeOpen(false);
    setErr(null);
  }, []);

  /** Give the password. On the way in, open the page he asked for. */
  const givePassword = useCallback(async (id: string, password: string): Promise<string | null> => {
    const r = await unlockNoteAction(id, password);
    if (!r.ok) return r.error;
    setNotes(r.notes);
    setLockFor(null);
    await open(id);
    return null;
  }, [open]);

  /** Put a password on the page he is reading. */
  const putLock = useCallback(async (password: string): Promise<string | null> => {
    const id = live.current.openId;
    if (!id) return "Open a page first.";
    await flush();                       // never lock a door on unsaved words
    const r = await lockNoteAction(id, password);
    if (!r.ok) return r.error;
    setNotes(r.notes);
    setLockDialog(null);
    return null;
  }, [flush]);

  /** Take the password off for good. */
  const dropLock = useCallback(async (password: string): Promise<string | null> => {
    const id = live.current.openId;
    if (!id) return "Open a page first.";
    const r = await removeLockAction(id, password);
    if (!r.ok) return r.error;
    setNotes(r.notes);
    setLockDialog(null);
    return null;
  }, []);

  /**
   * Shut the door again now. With no id, shuts all of them.
   *
   * Flushes first: once the door is shut the server refuses to save
   * that page, and a locked notebook that quietly swallowed his last
   * paragraph would be worse than no lock at all. Then, if the page
   * he was on has just gone behind a password, the editor is closed —
   * leaving the words on screen would make the lock a decoration.
   */
  const lockNow = useCallback(async (id?: string | null) => {
    if (live.current.openId) await flush();
    setBusy(true);
    const r = await relockNoteAction(id ?? null);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setNotes(r.notes);
    setPrefsOpen(false);
    const here = live.current.openId;
    if (here && !r.notes.some((x) => x.id === here && !x.sealed)) {
      setOpenId(null);
      setTitle("");
      setBlocks([newBlock()]);
      setStatus("idle");
    }
  }, [flush]);

  const trail = openId ? trailOf(notes, openId) : [];
  /** The page on screen, for the menu's lock section. */
  const openRow = openId ? notes.find((x) => x.id === openId) ?? null : null;
  /** Something is open that need not be — offer to shut it. */
  const anyOpenDoor = notes.some((x) => x.has_lock && !x.sealed);

  const renderTree = (parentId: string | null, depth: number): React.ReactNode =>
    childrenOf(notes, parentId)
      .filter((n) => !visible || visible.has(n.id))
      .map((n) => {
        const kids = childrenOf(notes, n.id).filter((k) => !visible || visible.has(k.id));
        const isCollapsed = collapsed.has(n.id) && !visible;
        return (
          <div key={n.id}>
            <div
              className={`nb-item${n.id === openId ? " nb-item--on" : ""}`}
              style={{ paddingLeft: 8 + depth * 14 }}
            >
              <button
                type="button"
                className={`nb-twist${kids.length ? "" : " nb-twist--leaf"}`}
                aria-label={isCollapsed ? "Show pages inside" : "Hide pages inside"}
                onClick={() => setCollapsed((c) => {
                  const next = new Set(c);
                  if (next.has(n.id)) next.delete(n.id); else next.add(n.id);
                  return next;
                })}
              >
                {kids.length ? (isCollapsed ? "▸" : "▾") : "·"}
              </button>
              <button
                type="button"
                className={`nb-item-face${n.sealed ? " nb-item-face--sealed" : ""}`}
                onClick={() => (n.sealed ? knock(n.id) : void open(n.id))}
                title={n.sealed ? "Locked — needs its password" : (n.title || UNTITLED)}
              >
                <span className="nb-item-ico" aria-hidden>{n.sealed ? "🔒" : (n.icon ?? "📄")}</span>
                <span className="nb-item-name">{n.title?.trim() || UNTITLED}</span>
                {/* Open, but it does carry a password — so he can see
                    at a glance which of them are his private ones
                    without having to shut them to find out. */}
                {n.has_lock && !n.sealed && (
                  <span className="nb-item-open" title="Unlocked for now" aria-hidden>🔓</span>
                )}
                {n.due_at && (
                  <span
                    className={`nb-due-dot${
                      n.due_repeat === "none" && isOverdue(n.due_at) ? " nb-due-dot--late" : ""
                    }`}
                    title={`Due ${whenLabel(n.due_at, n.due_has_time)}`}
                  >
                    {chipLabel(n.due_at, n.due_has_time, n.due_repeat)}
                  </span>
                )}
              </button>
              {/* Neither on a sealed row. Deleting a locked notebook
                  destroys exactly what the password protects, and
                  needs no reading to do it — the server refuses both
                  as well, this only keeps them out of reach. */}
              {!n.sealed && (
                <>
                  <button type="button" className="nb-item-add" title="Add a page inside this one"
                    onClick={() => void addPage(n.id)}>+</button>
                  <button type="button" className="nb-item-del" title="Delete this page"
                    onClick={() => void removePage(n.id)}>×</button>
                </>
              )}
            </div>
            {!isCollapsed && renderTree(n.id, depth + 1)}
          </div>
        );
      });

  const top = childrenOf(notes, null);

  return (
    <div
      className="nb"
      data-tree={treeOpen ? "open" : "shut"}
      /* "open" means the main pane has something in it — a page OR a
         password screen. On a phone the two panes stack, and a gate
         with the list still sitting above it put the password box
         below the fold on the one screen where there is nothing else
         to do. */
      data-page={openId || lockFor ? "open" : "shut"}
      data-font={prefs.font}
      data-size={prefs.size}
      data-wide={prefs.wide ? "yes" : "no"}
    >
      <NotesStyles />
      <QuietAppNav />

      <aside className="nb-side">
        <div className="nb-side-head">
          <span className="nb-brand">📓 Notepad</span>
          <span className="nb-private" title="Only you can open these">Private</span>
        </div>

        <div className="nb-search">
          <span aria-hidden>🔎</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages" aria-label="Search pages" />
          {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search">×</button>}
        </div>

        {/* Above the tree, not under it. At the bottom it sat below a
            list that grows, so the longer the notebook got the further
            away the way to start a NEW one was — and the only ＋ in
            reach was the one that files a page inside something. */}
        <button type="button" className="nb-new" onClick={() => void addPage(null)} disabled={busy}>
          ＋ New notebook
        </button>

        {anyOpenDoor && (
          <button
            type="button"
            className="nb-lockall"
            onClick={() => void lockNow(null)}
            disabled={busy}
            title="Shut every locked notebook again, now"
          >
            🔒 Lock everything
          </button>
        )}

        <div className="nb-tree">
          {top.length === 0 ? (
            <p className="nb-empty-side">Nothing here yet.<br />Make your first notebook above.</p>
          ) : visible && visible.size === 0 ? (
            <p className="nb-empty-side">No page called that.</p>
          ) : (
            renderTree(null, 0)
          )}
        </div>

      </aside>

      <main className="nb-main">
        {err && (
          <div className="nb-err" role="alert">
            {err}
            <button type="button" onClick={() => setErr(null)} aria-label="Dismiss">×</button>
          </div>
        )}

        {lockFor ? (
          <LockGate
            name={notes.find((x) => x.id === lockFor)?.title?.trim() || UNTITLED}
            give={(pw) => givePassword(lockFor, pw)}
            cancel={() => setLockFor(null)}
          />
        ) : !openId ? (
          <div className="nb-welcome">
            <div className="nb-welcome-ico" aria-hidden>📓</div>
            <h1>Your notepad</h1>
            {/* Said plainly, because the whole point of the thing is
                that he can write without weighing who will read it.
                It used to end "not the owner" — written while only a
                developer could open this. The owners read it now, so
                that line told the reader he was shut out of his own
                notebook. */}
            <p>
              Only you can see what is written here — not the office, not
              anyone else, nobody.
            </p>
            <p className="nb-welcome-how">
              Make a notebook like <strong>Ram Mandir</strong>, then put pages
              inside it with the <strong>＋</strong> that appears beside its
              name in the list. Pages can hold pages, as deep as you like.
            </p>
            <button type="button" className="nb-cta" onClick={() => void addPage(null)} disabled={busy}>
              Start a notebook
            </button>
          </div>
        ) : (
          <div className="nb-page">
            <div className="nb-bar">
              <button
                type="button"
                className="nb-pages"
                onClick={() => setTreeOpen((v) => !v)}
                aria-label="Show your pages"
              >
                ☰
              </button>
              <div className="nb-crumbs">
                {trail.map((c, i) => (
                  <span key={c.id}>
                    {i > 0 && <span className="nb-crumb-sep" aria-hidden>/</span>}
                    <button type="button" className="nb-crumb" onClick={() => void open(c.id)}>
                      {c.title?.trim() || UNTITLED}
                    </button>
                  </span>
                ))}
              </div>
              <div className="nb-due-wrap">
                <button
                  type="button"
                  className={`nb-due${dueAt ? " nb-due--set" : ""}${
                    // A repeating reminder is never "late" — its next
                    // turn is always ahead of it.
                    dueRepeat === "none" && isOverdue(dueAt) ? " nb-due--late" : ""
                  }`}
                  title={dueNextAt && dueRepeat !== "none"
                    ? `Next: ${whenLabel(dueNextAt, dueHasTime)}` : undefined}
                  onClick={() => setDueOpen((v) => !v)}
                  aria-expanded={dueOpen}
                >
                  {dueRepeat === "none" ? "⏰" : "🔁"}{" "}
                  {dueAt ? chipLabel(dueAt, dueHasTime, dueRepeat) : "Remind me"}
                </button>
                {dueOpen && (
                  <DuePicker
                    dueAt={dueAt}
                    hasTime={dueHasTime}
                    repeat={dueRepeat}
                    nextAt={dueNextAt}
                    choose={(d, t, rep, keep) => void chooseDue(d, t, rep, keep)}
                    close={() => setDueOpen(false)}
                  />
                )}
              </div>
              <div className="nb-undo" data-at={histAt}>
                <button
                  type="button"
                  onClick={() => step(true)}
                  disabled={hist.current.past.length === 0}
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                >
                  ↶
                </button>
                <button
                  type="button"
                  onClick={() => step(false)}
                  disabled={hist.current.future.length === 0}
                  title="Redo (Ctrl+Shift+Z)"
                  aria-label="Redo"
                >
                  ↷
                </button>
              </div>
              {/* Only when this page actually carries a password.
                  A lock button on every page would be one more thing
                  to explain on a screen whose whole virtue is that
                  there is almost nothing on it. */}
              {openRow?.has_lock && (
                <button
                  type="button"
                  className="nb-locked"
                  onClick={() => void lockNow(openId)}
                  title="Shut it again now"
                >
                  🔓 Lock
                </button>
              )}
              <SaveLight status={status} />
              <div className="nb-menu-wrap">
                <button
                  type="button"
                  className="nb-menu-btn"
                  onClick={() => setPrefsOpen((v) => !v)}
                  aria-label="Page settings"
                  aria-expanded={prefsOpen}
                >
                  ⋯
                </button>
                {prefsOpen && (
                  <PrefsMenu
                    prefs={prefs}
                    setPref={setPref}
                    hasLock={!!openRow?.has_lock}
                    lock={() => { setPrefsOpen(false); setLockDialog("set"); }}
                    unlock={() => { setPrefsOpen(false); setLockDialog("remove"); }}
                    lockNow={() => void lockNow(openId)}
                    close={() => setPrefsOpen(false)}
                  />
                )}
              </div>
            </div>

            <div className="nb-head">
              <div className="nb-icon-wrap">
                <button type="button" className="nb-icon" title="Change the icon"
                  onClick={() => setIconPickerFor(iconPickerFor ? null : openId)}>
                  {icon ?? "📄"}
                </button>
                {iconPickerFor && (
                  <IconPicker
                    choose={(e) => void chooseIcon(e)}
                    close={() => setIconPickerFor(null)}
                  />
                )}
              </div>
              <input
                id="nb-title"
                className="nb-title"
                value={title}
                onChange={(e) => onTitle(e.target.value)}
                onBlur={() => void flush()}
                placeholder={UNTITLED}
                aria-label="Page title"
              />
            </div>

            {/* No footer under the writing. A page used to end with a
                "add a page inside this one" button and a row of its
                children, which made every page look like a folder and
                put the ONLY visible way to add anything inside the
                page you happened to be on. Pages are made in the tree,
                where you can see where they are going. */}
            <BlockEditor blocks={blocks} setBlocks={setBlocks} onDirty={markDirty} />
          </div>
        )}
      </main>

      {lockDialog === "set" && (
        <LockDialog
          mode="set"
          name={openRow?.title?.trim() || UNTITLED}
          submit={putLock}
          close={() => setLockDialog(null)}
        />
      )}
      {lockDialog === "remove" && (
        <LockDialog
          mode="remove"
          name={openRow?.title?.trim() || UNTITLED}
          submit={dropLock}
          close={() => setLockDialog(null)}
        />
      )}
    </div>
  );
}

/**
 * Fold the app's own menu away while he is writing.
 *
 * He writes on a laptop, where the dark department menu takes 240px
 * of a 1280px screen for navigation he is not using — this is the one
 * page in the app you sit still inside. So the notepad borrows the
 * drawer the storekeeper roles already use: the menu folds to a thin
 * rail down the left edge and an arrow brings it back, with every
 * link still there.
 *
 * Done by adding a class to the shell rather than by a prop through
 * the layout, because the layout is a server component and cannot see
 * which route is open. The class is removed on the way out, including
 * when React tears this down on a navigation, so no other page can
 * ever inherit a folded menu.
 */
function QuietAppNav() {
  useEffect(() => {
    const shell = document.querySelector(".app-shell");
    if (!shell) return;
    shell.classList.add("notes-focus");

    /**
     * Unfold the menu the INSTANT a link is pressed, not when the next
     * page arrives.
     *
     * Leaving the notepad felt broken and it was not slow: the
     * dashboard takes about a second and a half to come back from
     * anywhere in this app — measured the same from /blocks and
     * /temples. The difference here was that the menu was hidden, so
     * for that whole second nothing on screen moved at all and the
     * only sign of life was the loading bar.
     *
     * Putting the menu back on the press means the drawer closes, the
     * highlight moves to where you are going, and the wait reads the
     * way it does on every other page. React removes the class again
     * on unmount; doing it twice is harmless.
     */
    const leaving = (e: Event) => {
      const link = (e.target as HTMLElement | null)?.closest?.("a[href]");
      if (!link) return;
      const href = link.getAttribute("href") ?? "";
      if (!href.startsWith("/") || href === "/notes") return;
      shell.classList.remove("notes-focus");
    };
    document.addEventListener("pointerdown", leaving, true);

    return () => {
      document.removeEventListener("pointerdown", leaving, true);
      shell.classList.remove("notes-focus");
    };
  }, []);
  return null;
}

/**
 * Close on a click outside, or on Escape.
 *
 * Every little panel on this page needs the same rule and the icon
 * picker did not have it: it could only be shut by finding its own
 * button again, which is behind the panel. One hook so the next
 * popover cannot forget.
 *
 * The listener is attached on a timeout because the click that OPENED
 * the panel is still travelling up the document — bind it now and the
 * panel closes on the very click that asked for it.
 */
function useDismiss(close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (!box.current) return;
      if (box.current.contains(e.target as Node)) return;
      /**
       * A native date or time popup is painted OUTSIDE the page.
       *
       * Chrome's little calendar is not in the DOM, so clicking a day
       * in it reads here as a click somewhere else, and this closed
       * the panel — destroying the input before its change event
       * could fire. The date he picked went nowhere and the chip
       * still read "pick a date". It cost a real reminder.
       *
       * The browser keeps focus on the field the whole time that
       * popup is up, so a click away from us while our own input
       * still holds focus is that popup, not the page behind it.
       */
      if (box.current.contains(document.activeElement)) return;
      close();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const t = window.setTimeout(() => document.addEventListener("mousedown", away), 0);
    document.addEventListener("keydown", esc);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [close]);
  return box;
}

function IconPicker({ choose, close }: { choose: (e: string | null) => void; close: () => void }) {
  const box = useDismiss(close);
  return (
    <div className="nb-icons" ref={box}>
      {ICONS.map((e) => (
        <button key={e} type="button" onClick={() => choose(e)}>{e}</button>
      ))}
      <button type="button" className="nb-icons-clear" onClick={() => choose(null)}>
        Clear
      </button>
    </div>
  );
}

/**
 * Once, or how often it comes back.
 *
 * Shown greyed until a date exists, because "every week" with no day
 * to start from means nothing — and hiding it entirely would make the
 * panel jump about as soon as he picked a date.
 */
function RepeatRow({
  repeat, pick, disabled,
}: {
  repeat: Repeat;
  pick: (r: Repeat) => void;
  disabled?: boolean;
}) {
  return (
    <div className="nb-rep" aria-disabled={disabled}>
      {REPEATS.map((r) => (
        <button
          key={r}
          type="button"
          disabled={disabled}
          className={`nb-rep-btn${r === repeat ? " nb-rep-btn--on" : ""}`}
          onClick={() => pick(r)}
        >
          {r === "none" ? "Once" : REPEAT_LABELS[r].replace("Every ", "")}
        </button>
      ))}
    </div>
  );
}

/**
 * Pick the day this page is for.
 *
 * Three taps for the three answers people actually give — today,
 * tomorrow, next week — and a date field for everything else. A
 * calendar grid built by hand would be prettier and worse: the
 * browser's own date field already speaks his phone's language and
 * opens the picker he knows.
 */
function DuePicker({
  dueAt, hasTime, repeat, nextAt, choose, close,
}: {
  dueAt: string | null;
  hasTime: boolean;
  repeat: Repeat;
  nextAt: string | null;
  choose: (day: string | null, time?: string | null, repeat?: Repeat, keepOpen?: boolean) => void;
  close: () => void;
}) {
  const box = useDismiss(close);
  const today = todayInIndia();
  const plus = (n: number) =>
    new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);
  const day = instantToDay(dueAt) || today;
  const time = instantToTime(dueAt);

  return (
    <div className="nb-duebox" ref={box}>
      {/*
        The one destructive button lives UP HERE, beside the heading.

        It used to be a wide red bar along the bottom, directly under
        the time field — which is precisely where the browser's own
        time list drops down and then disappears. Choose a time, go to
        tap something, and the tap lands on "Remove the date". It
        happened to him over and over. Nothing that throws work away
        belongs under a popup that is about to vanish.
      */}
      <div className="nb-duehead">
        <span className="nb-menu-label">Remind me on</span>
        {dueAt && (
          <button type="button" className="nb-duedrop" onClick={() => choose(null)}>
            Remove
          </button>
        )}
      </div>
      <div className="nb-duequick">
        <button type="button" onClick={() => choose(today, hasTime ? time : null, repeat, true)}>Today</button>
        <button type="button" onClick={() => choose(plus(1), hasTime ? time : null, repeat, true)}>Tomorrow</button>
        <button type="button" onClick={() => choose(plus(7), hasTime ? time : null, repeat, true)}>Next week</button>
      </div>
      <input
        type="date"
        className="nb-dueinput"
        value={instantToDay(dueAt)}
        min="2020-01-01"
        onChange={(e) => {
          if (e.target.value) choose(e.target.value, hasTime ? time : null, repeat, true);
        }}
        aria-label="Pick a date"
      />
      <input
        type="time"
        className="nb-dueinput nb-duetime"
        value={hasTime ? time : ""}
        onChange={(e) => choose(day, e.target.value || null, repeat, true)}
        aria-label="A time, if you want one"
      />

      <RepeatRow
        repeat={repeat}
        disabled={!dueAt}
        pick={(r) => choose(day, hasTime ? time : null, r, true)}
      />
      <p className="nb-duenote">
        {repeat !== "none" && nextAt
          ? `${REPEAT_LABELS[repeat]} — next on ${whenLabel(nextAt, hasTime)}. To you only.`
          : hasTime
            ? "A WhatsApp at that time, to you only."
            : "No time set — it goes out at 8 in the morning. To you only."}
      </p>
    </div>
  );
}

const FONT_LABELS: Record<NoteFont, { name: string; hint: string }> = {
  sans:  { name: "Default", hint: "Aa" },
  serif: { name: "Serif",   hint: "Aa" },
  mono:  { name: "Mono",    hint: "Aa" },
};

const SIZE_LABELS: Record<NoteSize, string> = { s: "Small", m: "Normal", l: "Large" };

/**
 * The ⋯ menu — font, size, full width.
 *
 * Three knobs and no more. Every one of them is reading comfort, they
 * are saved against the person and not the page, so setting the font
 * once sets it for everything he owns.
 */
function PrefsMenu({
  prefs, setPref, hasLock, lock, unlock, lockNow, close,
}: {
  prefs: NotePrefs;
  setPref: (p: Partial<NotePrefs>) => void | Promise<void>;
  /** Does the page on screen carry a password of its own? */
  hasLock: boolean;
  lock: () => void;
  unlock: () => void;
  lockNow: () => void;
  close: () => void;
}) {
  const box = useDismiss(close);
  return (
    <div className="nb-menu" ref={box} role="menu">
      <div className="nb-menu-label">Font</div>
      <div className="nb-fonts">
        {(Object.keys(FONT_LABELS) as NoteFont[]).map((f) => (
          <button
            key={f}
            type="button"
            className={`nb-font nb-font--${f}${prefs.font === f ? " nb-font--on" : ""}`}
            onClick={() => void setPref({ font: f })}
          >
            <span className="nb-font-aa">{FONT_LABELS[f].hint}</span>
            <span className="nb-font-name">{FONT_LABELS[f].name}</span>
          </button>
        ))}
      </div>

      <div className="nb-menu-label">Text size</div>
      <div className="nb-sizes">
        {(Object.keys(SIZE_LABELS) as NoteSize[]).map((z) => (
          <button
            key={z}
            type="button"
            className={`nb-size${prefs.size === z ? " nb-size--on" : ""}`}
            onClick={() => void setPref({ size: z })}
          >
            {SIZE_LABELS[z]}
          </button>
        ))}
      </div>

      <div className="nb-menu-sep" />

      <button
        type="button"
        className="nb-toggle"
        onClick={() => void setPref({ wide: !prefs.wide })}
        role="menuitemcheckbox"
        aria-checked={prefs.wide}
      >
        <span>
          Full width
          <small>Let the writing run the whole way across</small>
        </span>
        <span className={`nb-switch${prefs.wide ? " nb-switch--on" : ""}`} aria-hidden>
          <i />
        </span>
      </button>

      {/* Everything above is how the notebook LOOKS, and is his for
          every page. Everything below is about THIS page, which is a
          different kind of thing — hence the label, not just a line. */}
      <div className="nb-menu-sep" />
      <div className="nb-menu-label">This page</div>

      {hasLock ? (
        <>
          <button type="button" className="nb-menu-row" role="menuitem" onClick={lockNow}>
            <span>🔒 Lock it now</span>
            <small>Shut the door again without closing the browser</small>
          </button>
          <button type="button" className="nb-menu-row" role="menuitem" onClick={unlock}>
            <span>🗝️ Remove the password</span>
            <small>Anyone who can open your notepad could read it</small>
          </button>
        </>
      ) : (
        <button type="button" className="nb-menu-row" role="menuitem" onClick={lock}>
          <span>🔒 Lock this page</span>
          <small>Set a password for it and everything inside it</small>
        </button>
      )}
    </div>
  );
}

/**
 * The door.
 *
 * Shown in the page pane, not as a modal over the writing, because
 * there is no writing to show: the body of a sealed page never left
 * the server and neither did the names of the pages inside it. This
 * screen genuinely has nothing behind it.
 */
function LockGate({
  name, give, cancel,
}: {
  name: string;
  give: (password: string) => Promise<string | null>;
  cancel: () => void;
}) {
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  // Straight into the box: he came here to type a password, and a
  // password screen you have to click first is just a wall.
  useEffect(() => { field.current?.focus(); }, []);

  const go = async () => {
    if (!pw || busy) return;
    setBusy(true);
    setWhy(null);
    const bad = await give(pw);
    setBusy(false);
    if (bad) {
      setWhy(bad);
      setPw("");
      field.current?.focus();
    }
  };

  return (
    <div className="nb-gate">
      <div className="nb-gate-ico" aria-hidden>🔒</div>
      <h1>{name}</h1>
      <p>This notebook is locked. Type its password to open it.</p>
      <form
        className="nb-gate-form"
        onSubmit={(e) => { e.preventDefault(); void go(); }}
      >
        <input
          ref={field}
          type="password"
          value={pw}
          onChange={(e) => { setPw(e.target.value); setWhy(null); }}
          placeholder="Password"
          aria-label="Password"
          autoComplete="off"
          disabled={busy}
        />
        <button type="submit" className="nb-cta" disabled={!pw || busy}>
          {busy ? "Opening…" : "Open"}
        </button>
      </form>
      {why && <p className="nb-gate-no" role="alert">{why}</p>}
      <button type="button" className="nb-gate-back" onClick={cancel}>
        Leave it shut
      </button>
    </div>
  );
}

/**
 * Setting a password, or taking one off.
 *
 * Typed twice when setting it, once when removing it. The honest line
 * about what this does and does not protect is in the dialog itself
 * and not in a tooltip: a lock that is quietly weaker than the person
 * believes is worse than no lock, and he is the one deciding what to
 * write behind it.
 */
function LockDialog({
  mode, name, submit, close,
}: {
  mode: "set" | "remove";
  name: string;
  submit: (password: string) => Promise<string | null>;
  close: () => void;
}) {
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const box = useDismiss(close);

  useEffect(() => { field.current?.focus(); }, []);

  const setting = mode === "set";
  const ready = setting ? pw.length >= MIN_LOCK_LENGTH && again.length > 0 : pw.length > 0;

  const go = async () => {
    if (!ready || busy) return;
    if (setting && pw !== again) {
      setWhy("Those two do not match.");
      setAgain("");
      return;
    }
    setBusy(true);
    setWhy(null);
    const bad = await submit(pw);
    setBusy(false);
    if (bad) { setWhy(bad); return; }
    close();
  };

  return (
    <div className="nb-modal-wrap">
      <div className="nb-modal" ref={box} role="dialog" aria-modal="true">
        <h2>{setting ? "Lock this page" : "Remove the password"}</h2>
        <p className="nb-modal-sub">
          {setting ? (
            <>
              <strong>{name}</strong> and every page inside it will ask for this
              password before it opens.
            </>
          ) : (
            <>
              Type the password for <strong>{name}</strong> to take it off. After
              that, anyone who can open your notepad can read it.
            </>
          )}
        </p>

        <form onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <input
            ref={field}
            type="password"
            value={pw}
            onChange={(e) => { setPw(e.target.value); setWhy(null); }}
            placeholder={setting ? "New password" : "Password"}
            aria-label="Password"
            autoComplete="off"
            disabled={busy}
          />
          {setting && (
            <input
              type="password"
              value={again}
              onChange={(e) => { setAgain(e.target.value); setWhy(null); }}
              placeholder="Type it again"
              aria-label="Type the password again"
              autoComplete="off"
              disabled={busy}
            />
          )}

          {setting && (
            /* Said plainly, once, where he is making the decision.
               There is no way to send him a new password and nobody
               else can look it up — if he wants it recoverable, the
               honest answer is to write it down somewhere, not for
               this dialog to pretend otherwise. */
            <p className="nb-modal-warn">
              Write it down somewhere safe. If you forget it, nobody can tell
              you what it was — only Daksh can take the lock off from the
              database. The password keeps people out of this screen; it does
              not scramble what you have written.
            </p>
          )}

          {why && <p className="nb-modal-no" role="alert">{why}</p>}

          <div className="nb-modal-row">
            <button type="button" className="nb-modal-ghost" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button
              type="submit"
              className={`nb-modal-go${setting ? "" : " nb-modal-go--warn"}`}
              disabled={!ready || busy}
            >
              {busy ? "Working…" : setting ? "Lock it" : "Remove it"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Deliberately quiet. A save light that shouts is a save light that
 *  makes people doubt the thing is working. */
function SaveLight({ status }: { status: Status }) {
  const map: Record<Status, { t: string; c: string }> = {
    idle:   { t: "", c: "" },
    dirty:  { t: "Unsaved", c: "nb-save--dirty" },
    saving: { t: "Saving…", c: "nb-save--saving" },
    saved:  { t: "Saved", c: "nb-save--ok" },
    error:  { t: "Not saved", c: "nb-save--bad" },
  };
  const s = map[status];
  if (!s.t) return <span className="nb-save" />;
  return <span className={`nb-save ${s.c}`}>{s.t}</span>;
}
