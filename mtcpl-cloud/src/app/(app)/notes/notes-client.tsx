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
  UNTITLED, childrenOf, newBlock, parseBlocks, trailOf,
  type Block, type NoteFont, type NotePrefs, type NoteRow, type NoteSize,
} from "@/lib/notes";
import {
  createNoteAction, deleteNoteAction, openNoteAction,
  saveNoteAction, saveNotePrefsAction, setNoteIconAction,
} from "./actions";
import { BlockEditor } from "./block-editor";
import { NotesStyles } from "./notes-styles";

const SAVE_AFTER_MS = 900;

/** Enough to label a notebook, few enough to pick from without a
 *  search box. A full emoji picker is a library; this is a row. */
const ICONS = ["📄","📓","🛕","🧱","✂️","🪨","💰","📦","🚚","📐","🔧","📅","⭐","🔥","✅","💡","📞","🧾","🏗️","🙏"];

type Status = "idle" | "dirty" | "saving" | "saved" | "error";

export function NotesClient({
  initialNotes,
  initialPrefs,
}: {
  initialNotes: NoteRow[];
  initialPrefs: NotePrefs;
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
  const [busy, setBusy] = useState(false);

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
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void flush();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flush]);

  const open = useCallback(async (id: string) => {
    if (id === live.current.openId) return;
    if (live.current.openId) await flush();   // never switch away from unsaved words
    setBusy(true);
    const r = await openNoteAction(id);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setOpenId(id);
    setTreeOpen(false);
    setTitle(r.title === UNTITLED ? "" : r.title);
    setIcon(r.icon);
    setBlocks(parseBlocks(r.body));
    setStatus("idle");
    setErr(null);
  }, [flush]);

  const addPage = useCallback(async (parentId: string | null) => {
    if (live.current.openId) await flush();
    setBusy(true);
    const r = await createNoteAction(parentId);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    const row: NoteRow = {
      id: r.id, parent_id: parentId, title: "", icon: null,
      position: Number.MAX_SAFE_INTEGER, updated_at: new Date().toISOString(),
    };
    setNotes((ns) => [...ns, row]);
    if (parentId) setCollapsed((c) => { const n = new Set(c); n.delete(parentId); return n; });
    setOpenId(r.id);
    setTreeOpen(false);
    setTitle("");
    setIcon(null);
    setBlocks([newBlock()]);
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

  const trail = openId ? trailOf(notes, openId) : [];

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
              <button type="button" className="nb-item-face" onClick={() => void open(n.id)} title={n.title || UNTITLED}>
                <span className="nb-item-ico" aria-hidden>{n.icon ?? "📄"}</span>
                <span className="nb-item-name">{n.title?.trim() || UNTITLED}</span>
              </button>
              <button type="button" className="nb-item-add" title="Add a page inside this one"
                onClick={() => void addPage(n.id)}>+</button>
              <button type="button" className="nb-item-del" title="Delete this page"
                onClick={() => void removePage(n.id)}>×</button>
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
      data-page={openId ? "open" : "shut"}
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

        {!openId ? (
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
                  <PrefsMenu prefs={prefs} setPref={setPref} close={() => setPrefsOpen(false)} />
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
                  <div className="nb-icons">
                    {ICONS.map((e) => (
                      <button key={e} type="button" onClick={() => void chooseIcon(e)}>{e}</button>
                    ))}
                    <button type="button" className="nb-icons-clear" onClick={() => void chooseIcon(null)}>
                      Clear
                    </button>
                  </div>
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
    return () => shell.classList.remove("notes-focus");
  }, []);
  return null;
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
  prefs, setPref, close,
}: {
  prefs: NotePrefs;
  setPref: (p: Partial<NotePrefs>) => void | Promise<void>;
  close: () => void;
}) {
  // Click anywhere else, or press Escape, and it goes away — a menu
  // you can only shut by finding its own button again is a menu that
  // sits over the words.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) close();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    // Defer: the click that OPENED the menu is still travelling.
    const t = window.setTimeout(() => document.addEventListener("mousedown", away), 0);
    document.addEventListener("keydown", esc);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [close]);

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
