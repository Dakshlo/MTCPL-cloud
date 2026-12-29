"use client";

/**
 * The writing surface.
 *
 * ── Why contentEditable and not <textarea> ────────────────────────
 *
 * A textarea cannot show a heading as a heading or a tick box as a
 * tick box, and the whole point of this was that it should feel like
 * Notion rather than like a form. So each block is its own
 * contentEditable line, holding PLAIN TEXT only.
 *
 * ── The caret rule ────────────────────────────────────────────────
 *
 * A contentEditable whose text React owns puts the caret back at the
 * start on every keystroke. The fix, and the only subtle thing in this
 * file: typing pushes text OUT of the DOM into state, and state is
 * pushed back into the DOM only when the two disagree. While somebody
 * types they already agree, so React never touches the node they are
 * standing in. Changing a block's type, loading a page or deleting a
 * line are the cases where they disagree, and those are exactly the
 * cases where the caret is meant to move.
 *
 * ── No inline bold ────────────────────────────────────────────────
 *
 * Deliberate, and the one real gap in v1. Bold inside a line means
 * either storing HTML — a sanitiser between a person and their own
 * words, forever — or storing offset marks and mapping the browser's
 * selection onto them, which is a week of edge cases. Headings, lists
 * and tick boxes carry nearly all of what a notebook needs. If he
 * misses it, marks are the next thing to build, not HTML.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BLOCK_TYPES, MAX_INDENT, REPEATS, REPEAT_LABELS, bulletAt, canIndent,
  chipLabel, dayToInstant, indentOf, instantToDay, instantToTime, isOverdue,
  newBlock, numberAt, numberLabel, parseRepeat, todayInIndia, whenLabel,
  type Block, type BlockType, type Repeat,
} from "@/lib/notes";

/** What a block looks like, and what typing turns into one. */
const SPEC: Record<BlockType, { label: string; hint: string; md?: string[]; icon: string }> = {
  p:       { label: "Text",           hint: "Write something, or press / for blocks", icon: "¶" },
  h1:      { label: "Heading",        hint: "Heading",      md: ["#"],          icon: "H₁" },
  h2:      { label: "Sub-heading",    hint: "Sub-heading",  md: ["##"],         icon: "H₂" },
  h3:      { label: "Small heading",  hint: "Small heading", md: ["###"],       icon: "H₃" },
  bullet:  { label: "Bulleted list",  hint: "List",         md: ["-", "*", "•"], icon: "•" },
  number:  { label: "Numbered list",  hint: "List",         md: ["1.", "1)"],   icon: "1." },
  todo:    { label: "To-do",          hint: "To-do",        md: ["[]", "[ ]"],  icon: "☐" },
  quote:   { label: "Quote",          hint: "Quote",        md: [">"],          icon: "❝" },
  divider: { label: "Divider",        hint: "",             md: ["---", "***"], icon: "—" },
  remind:  { label: "Reminder",       hint: "What should I remind you about?",
                                                            md: ["!"],          icon: "⏰" },
};

/**
 * "## something" at the head of a line → h2, and the text that follows.
 *
 * Matches the PREFIX rather than waiting for a trailing space. Waiting
 * for the space assumes one input event per keystroke, which is true
 * of a desk keyboard and not of a phone's — Android's keyboard sends
 * whole words, and a one-line paste sends the lot — so on a phone the
 * shortcut silently did nothing. Matching the prefix fires on whatever
 * event the marker and its space happen to arrive in.
 */
/**
 * The deepest a line may sit, given the line above it.
 *
 * Tab enforces this, so the typed "  - " and a pasted markdown list
 * have to as well — otherwise the first line of a page could be typed
 * straight to depth 2 and render as "a." under nothing, and the
 * numbering has no run to count.
 */
function ceilingUnder(above: Block | null | undefined): number {
  return above && canIndent(above.type)
    ? Math.min(indentOf(above) + 1, MAX_INDENT)
    : 0;
}

function mdTypeFor(text: string): { type: BlockType; rest: string; indent: number } | null {
  /**
   * Leading spaces say how deep the line is, two to a level.
   *
   * A phone keyboard has no Tab, so "  - " is the only way to write a
   * sub-item on the device he is most likely to be holding, and it is
   * the convention every markdown editor already uses.
   */
  const lead = text.length - text.trimStart().length;
  const body = text.slice(lead);
  const sp = body.indexOf(" ");
  if (sp <= 0) return null;
  const head = body.slice(0, sp);
  for (const t of BLOCK_TYPES) {
    if (SPEC[t].md?.includes(head)) {
      return {
        type: t,
        rest: body.slice(sp + 1),
        indent: canIndent(t) ? Math.min(Math.floor(lead / 2), MAX_INDENT) : 0,
      };
    }
  }
  return null;
}

/**
 * The clock on a reminder line.
 *
 * Deliberately small: a line that says "call the supplier" with a date
 * on the end. The page-level ⏰ in the bar is the same idea for the
 * whole page; this is the same idea for one line of it.
 */
function RemindControl({
  block, onSet,
}: {
  block: Block;
  onSet: (remindAt: string | null, hasTime: boolean, repeat: Repeat) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current) return;
      if (box.current.contains(e.target as Node)) return;
      /**
       * A native date popup lives outside the page — see the same
       * guard on useDismiss in notes-client. Clicking a day in
       * Chrome's calendar used to close this panel and take the
       * input down with it before onChange ran, so the date was
       * dropped and the line still said "set a time". Focus stays
       * on our own field while that popup is up, which is how we
       * tell it apart from a click on the page behind.
       */
      if (box.current.contains(document.activeElement)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    // Next tick, or the very click that opened this closes it again.
    const t = window.setTimeout(() => document.addEventListener("mousedown", away), 0);
    document.addEventListener("keydown", esc);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const day = instantToDay(block.remindAt) || todayInIndia();
  const time = instantToTime(block.remindAt);

  const repeat = parseRepeat(block.repeat);

  const set = (d: string, t: string | null, rep: Repeat = repeat) => {
    const iso = dayToInstant(d, t);
    if (iso) onSet(iso, !!t, rep);
  };

  // Three taps that never touch the browser's own calendar — the
  // page-level picker has had these from the start, and this one not
  // having them is why every date here went through the native popup.
  const plus = (k: number) =>
    new Date(Date.parse(todayInIndia()) + k * 86_400_000).toISOString().slice(0, 10);

  // Something that comes back is never late; its next turn is ahead.
  const late = repeat === "none" && isOverdue(block.remindAt);

  return (
    <div className="nb-rc" ref={box}>
      <button
        type="button"
        className={`nb-rc-btn${block.remindAt ? " nb-rc-btn--set" : ""}${late ? " nb-rc-btn--late" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={block.remindAt && repeat !== "none"
          ? `Next: ${whenLabel(block.remindAt, block.hasTime)}` : undefined}
      >
        {block.remindAt
          ? `${repeat === "none" ? "" : "🔁 "}${chipLabel(block.remindAt, block.hasTime, repeat)}`
          : "set a time"}
      </button>

      {open && (
        <div className="nb-rc-box">
          {/* Remove sits beside the heading, not under the time
              field — see the same note on DuePicker in notes-client. */}
          <div className="nb-duehead">
            <span className="nb-menu-label">Remind me on</span>
            {block.remindAt && (
              <button
                type="button"
                className="nb-duedrop"
                onClick={() => { onSet(null, false, "none"); setOpen(false); }}
              >
                Remove
              </button>
            )}
          </div>
          <div className="nb-duequick">
            <button type="button" onClick={() => set(todayInIndia(), block.hasTime ? time : null)}>Today</button>
            <button type="button" onClick={() => set(plus(1), block.hasTime ? time : null)}>Tomorrow</button>
            <button type="button" onClick={() => set(plus(7), block.hasTime ? time : null)}>Next week</button>
          </div>
          <input
            type="date"
            className="nb-dueinput"
            value={instantToDay(block.remindAt)}
            onChange={(e) => { if (e.target.value) set(e.target.value, block.hasTime ? time : null); }}
            aria-label="Date"
          />
          <input
            type="time"
            className="nb-dueinput nb-rc-time"
            value={block.hasTime ? time : ""}
            onChange={(e) => set(day, e.target.value || null)}
            aria-label="Time, if you want one"
          />

          <div className="nb-rep" aria-disabled={!block.remindAt}>
            {REPEATS.map((r) => (
              <button
                key={r}
                type="button"
                disabled={!block.remindAt}
                className={`nb-rep-btn${r === repeat ? " nb-rep-btn--on" : ""}`}
                onClick={() => set(day, block.hasTime ? time : null, r)}
              >
                {r === "none" ? "Once" : REPEAT_LABELS[r].replace("Every ", "")}
              </button>
            ))}
          </div>

          <p className="nb-duenote">
            {repeat !== "none" && block.remindAt
              ? `${REPEAT_LABELS[repeat]} — next on ${whenLabel(block.remindAt, block.hasTime)}.`
              : block.hasTime
                ? "At that time."
                : "No time set — it goes out at 8 in the morning."}
          </p>
        </div>
      )}
    </div>
  );
}

export function BlockEditor({
  blocks,
  setBlocks,
  onDirty,
}: {
  blocks: Block[];
  setBlocks: (next: Block[]) => void;
  onDirty: () => void;
}) {
  const refs = useRef(new Map<string, HTMLDivElement>());
  // Which block to put the caret in after the next render, and where.
  const focusWanted = useRef<{ id: string; at: "start" | "end" } | null>(null);
  const [slash, setSlash] = useState<{ id: string; q: string } | null>(null);

  const setRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) refs.current.set(id, el);
    else refs.current.delete(id);
  }, []);

  /** Push state into the DOM only where they disagree — the caret rule. */
  useEffect(() => {
    for (const b of blocks) {
      const el = refs.current.get(b.id);
      if (el && el.textContent !== b.text) el.textContent = b.text;
    }
  }, [blocks]);

  useEffect(() => {
    const want = focusWanted.current;
    if (!want) return;
    focusWanted.current = null;
    const el = refs.current.get(want.id);
    if (!el) return;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(want.at === "start");
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [blocks]);

  const caretAtStart = (el: HTMLElement) => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return false;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(el);
    r.setEnd(sel.getRangeAt(0).endContainer, sel.getRangeAt(0).endOffset);
    return r.toString().length === 0;
  };

  const patch = (i: number, p: Partial<Block>) => {
    const next = blocks.slice();
    next[i] = { ...next[i], ...p };
    setBlocks(next);
    onDirty();
  };

  const onInput = (i: number, el: HTMLDivElement) => {
    const text = el.textContent ?? "";
    const b = blocks[i];

    // Markdown shortcut, as soon as the marker and its space are there.
    if (b.type === "p") {
      const md = mdTypeFor(text);
      if (md) {
        const { type: t, rest } = md;
        const next = blocks.slice();
        // The typed depth only applies when it asked for one; otherwise
        // the line keeps the depth it already had, so turning an
        // indented paragraph into a bullet does not throw it back out
        // to the margin.
        const depth = Math.min(
          md.indent || (canIndent(t) ? indentOf(b) : 0),
          ceilingUnder(i > 0 ? blocks[i - 1] : null),
        );
        next[i] = {
          ...b, type: t, text: t === "divider" ? "" : rest,
          ...(depth > 0 ? { indent: depth } : { indent: undefined }),
          ...(t === "todo" ? { checked: false } : {}),
          ...(t === "remind" ? {} : { remindAt: null, hasTime: false }),
        };
        // A divider is not a place to stand: give it a line underneath.
        if (t === "divider" && !blocks[i + 1]) next.splice(i + 1, 0, newBlock());
        setBlocks(next);
        onDirty();
        focusWanted.current = { id: t === "divider" ? next[i + 1].id : b.id, at: "end" };
        return;
      }
    }

    if (text.startsWith("/") && b.type === "p") setSlash({ id: b.id, q: text.slice(1).toLowerCase() });
    else if (slash?.id === b.id) setSlash(null);

    // Text only — never re-render the line being typed in.
    const next = blocks.slice();
    next[i] = { ...b, text };
    setBlocks(next);
    onDirty();
  };

  const applySlash = (i: number, type: BlockType) => {
    const next = blocks.slice();
    next[i] = {
      ...next[i], type, text: "",
      ...(canIndent(type) ? {} : { indent: undefined }),
      ...(type === "todo" ? { checked: false } : {}),
      ...(type === "remind" ? {} : { remindAt: null, hasTime: false }),
    };
    if (type === "divider" && !next[i + 1]) next.splice(i + 1, 0, newBlock());
    setSlash(null);
    setBlocks(next);
    onDirty();
    focusWanted.current = { id: type === "divider" ? next[i + 1].id : next[i].id, at: "end" };
  };

  /**
   * Start a new block below block i.
   *
   * Shared by Enter, by Shift+Enter and by the beforeinput guard, so a
   * line break can only ever become a new block and never a <br>.
   */
  const splitAt = (i: number) => {
    const b = blocks[i];
    // A list carries on; everything else drops back to plain text, so
    // Enter twice at the end of a list gets you out of it.
    const carry = b.type === "bullet" || b.type === "number" || b.type === "todo";
    const depth = indentOf(b);
    if (carry && b.text.trim() === "") {
      // An empty indented list line steps OUT before it gives up being
      // a list at all, so Enter walks back up the levels the way it
      // walked down them.
      if (depth > 0) { patch(i, { indent: depth - 1 }); return; }
      patch(i, { type: "p", checked: undefined });
      return;
    }
    const fresh = newBlock(carry ? b.type : "p", "", carry ? depth : 0);
    if (carry && b.type === "todo") fresh.checked = false;
    const next = blocks.slice();
    next.splice(i + 1, 0, fresh);
    setBlocks(next);
    onDirty();
    focusWanted.current = { id: fresh.id, at: "start" };
  };

  /**
   * The line-break guard.
   *
   * A block holds one line and nothing else. A line break that reaches
   * the DOM becomes a <br>, and textContent reads straight past it —
   * so several visible lines would save as one run-on string with the
   * breaks gone for good.
   *
   * keydown catches a person pressing Enter, and that path is tested.
   * It does NOT catch a phone keyboard, an IME, dictation or a paste,
   * which can insert a paragraph with no key ever going down.
   * beforeinput is the event the DOM mutation is about to follow, so
   * it catches those. Belt and braces, not a fix for a seen bug: the
   * mobile paths are reasoned, not reproduced, because the automation
   * here cannot produce them.
   */
  const onBeforeInput = (e: React.FormEvent<HTMLDivElement>, i: number) => {
    const ev = e.nativeEvent as InputEvent;
    if (ev.inputType === "insertParagraph" || ev.inputType === "insertLineBreak") {
      e.preventDefault();
      splitAt(i);
      return;
    }
    // Text arriving with its own newlines in it — an IME, a dictation,
    // an autofill. The DOM would drop the breaks and run the lines
    // together; turn them into the blocks they are asking to be.
    if (ev.inputType === "insertText" && ev.data && ev.data.includes("\n")) {
      e.preventDefault();
      insertLines(i, e.currentTarget, ev.data);
    }
  };

  /**
   * Put a multi-line string in as real blocks, from wherever it came.
   *
   * Lines that start with a marker become that kind of block, so a
   * list pasted out of WhatsApp arrives as a list.
   */
  const insertLines = (i: number, el: HTMLDivElement, text: string) => {
    const lines = text.split(/\r?\n/).filter((l, k, a) => l.trim() !== "" || k === a.length - 1);
    if (lines.length === 0) return;
    // Depth is clamped against the line before it IN THE PASTE, not
    // against the document, so a nested list keeps its own shape while
    // still never jumping two levels at once.
    const made: Block[] = [];
    let prev: Block | null = i > 0 ? blocks[i - 1] : null;
    for (const line of lines) {
      const md = mdTypeFor(line);
      const made1: Block =
        md && md.type !== "divider"
          ? {
              ...newBlock(md.type, md.rest, Math.min(md.indent, ceilingUnder(prev))),
              ...(md.type === "todo" ? { checked: false } : {}),
            }
          : newBlock("p", line);
      made.push(made1);
      prev = made1;
    }
    const next = blocks.slice();
    const head = next[i];
    // Typing into an empty line replaces it; typing into a line with
    // words already in it goes after, so nothing is overwritten.
    const existing = el.textContent ?? head.text;
    if (existing.trim() === "") next.splice(i, 1, ...made);
    else {
      next[i] = { ...head, text: existing };
      next.splice(i + 1, 0, ...made);
    }
    setBlocks(next);
    onDirty();
    focusWanted.current = { id: made[made.length - 1].id, at: "end" };
  };

  /**
   * Push a line in, or pull it back out.
   *
   * A line may only ever be one step deeper than the one above it.
   * Without that rule you can Tab the first line of a page to depth 3
   * and get a sub-sub-sub-item of nothing — numbered i., because its
   * run has no parent to count from. With it, depth is always
   * something you can see the reason for on screen.
   */
  const shift = (i: number, by: 1 | -1) => {
    const b = blocks[i];
    if (!canIndent(b.type)) return false;
    const d = indentOf(b);
    if (by < 0) {
      if (d === 0) return false;
      patch(i, { indent: d - 1 });
      return true;
    }
    const above = i > 0 ? blocks[i - 1] : null;
    const ceiling = above && canIndent(above.type)
      ? Math.min(indentOf(above) + 1, MAX_INDENT)
      : 0;
    if (d >= ceiling) return false;
    patch(i, { indent: d + 1 });
    return true;
  };

  /**
   * The "+ Sub-point" button: a point UNDER this one.
   *
   * Tab has done this since the sub-lines were built, and nobody found
   * it, because nothing on the screen said so and a phone has no Tab.
   *
   * An empty line becomes the sub-point itself. A line with words in
   * it keeps them and gets a new line at the end of whatever is
   * already under it, which is where the next point belongs.
   */
  const canSub = (i: number) => {
    const b = blocks[i];
    const d = indentOf(b);
    return b.text.trim() === ""
      ? d < ceilingUnder(i > 0 ? blocks[i - 1] : null)
      : d < MAX_INDENT;
  };

  const addSub = (i: number) => {
    const b = blocks[i];
    if (!canSub(i)) return;
    if (b.text.trim() === "") {
      if (shift(i, 1)) focusWanted.current = { id: b.id, at: "end" };
      return;
    }
    const d = indentOf(b);
    let end = i + 1;
    while (end < blocks.length && canIndent(blocks[end].type) && indentOf(blocks[end]) > d) end++;
    // Pressed twice: go back to the blank one waiting there, rather
    // than stacking up empty numbers.
    const last = blocks[end - 1];
    if (end - 1 > i && last.text.trim() === "" && indentOf(last) === d + 1) {
      focusWanted.current = { id: last.id, at: "end" };
      setBlocks(blocks.slice());
      return;
    }
    const fresh = newBlock(b.type, "", d + 1);
    if (b.type === "todo") fresh.checked = false;
    const next = blocks.slice();
    next.splice(end, 0, fresh);
    setBlocks(next);
    onDirty();
    focusWanted.current = { id: fresh.id, at: "start" };
  };

  const stepOut = (i: number) => {
    if (shift(i, -1)) focusWanted.current = { id: blocks[i].id, at: "end" };
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, i: number) => {
    const b = blocks[i];
    const el = e.currentTarget;

    if (slash?.id === b.id && (e.key === "Escape")) {
      setSlash(null);
      e.preventDefault();
      return;
    }

    /**
     * Tab indents; Shift+Tab steps back out.
     *
     * preventDefault either way, even when nothing moves. Tab's
     * default here is to leap the caret out of the writing and onto
     * the next control, and a person pressing it at the top of a
     * numbered list meant to indent — losing their place in the
     * document instead would read as the editor having thrown them
     * out.
     */
    if (e.key === "Tab") {
      e.preventDefault();
      if (shift(i, e.shiftKey ? -1 : 1)) {
        focusWanted.current = { id: b.id, at: "end" };
      }
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (!e.shiftKey && slash?.id === b.id) {
        const hits = slashHits(slash.q);
        if (hits.length) { applySlash(i, hits[0]); return; }
      }
      // Shift+Enter makes a new block too. A soft break inside a line
      // would be the one place a block held two lines, and every
      // reader of the document would have to handle it.
      splitAt(i);
      return;
    }

    if (e.key === "Backspace" && caretAtStart(el)) {
      // An indented line steps out before anything else happens. The
      // alternative is that Backspace at the head of a sub-item
      // swallows it into the line above, which is never what somebody
      // tidying up an indent meant.
      if (indentOf(b) > 0) {
        e.preventDefault();
        patch(i, { indent: indentOf(b) - 1 });
        focusWanted.current = { id: b.id, at: "start" };
        return;
      }
      // A styled empty line becomes a plain one before it is removed —
      // one Backspace to undo "make this a heading" is what a person
      // expects, and it saves them retyping the words.
      if (b.type !== "p" && b.text === "") {
        e.preventDefault();
        patch(i, { type: "p", checked: undefined });
        return;
      }
      if (i > 0) {
        e.preventDefault();
        const prev = blocks[i - 1];
        const next = blocks.slice();
        next[i - 1] = { ...prev, text: prev.text + b.text };
        next.splice(i, 1);
        setBlocks(next);
        onDirty();
        focusWanted.current = { id: prev.id, at: prev.text ? "end" : "start" };
      }
      return;
    }

    if (e.key === "ArrowUp" && i > 0 && caretAtStart(el)) {
      e.preventDefault();
      focusWanted.current = { id: blocks[i - 1].id, at: "end" };
      setBlocks(blocks.slice());
      return;
    }
    if (e.key === "ArrowDown" && i < blocks.length - 1) {
      const sel = window.getSelection();
      const atEnd = sel && sel.focusOffset === (el.textContent ?? "").length;
      if (atEnd) {
        e.preventDefault();
        focusWanted.current = { id: blocks[i + 1].id, at: "start" };
        setBlocks(blocks.slice());
      }
    }
  };

  /**
   * Paste is always plain text, and multi-line paste becomes blocks.
   *
   * Never handed to the browser: left alone it pastes the source's
   * HTML, so copying from a website drops styled spans — and, worse,
   * <br>s — into a block that is supposed to hold one line of text.
   * A list pasted from WhatsApp should arrive as a list, not as one
   * long line.
   */
  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>, i: number) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    if (!text.includes("\n")) {
      // One line: drop it in at the caret as a text node, then let the
      // normal input path pull it into state.
      const sel = window.getSelection();
      if (sel && sel.rangeCount) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        const node = document.createTextNode(text);
        r.insertNode(node);
        r.setStartAfter(node);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
      onInput(i, e.currentTarget);
      return;
    }
    insertLines(i, e.currentTarget, text);
  };

  return (
    <div className="nb-doc">
      {blocks.map((b, i) => {
        if (b.type === "divider") {
          return (
            <div key={b.id} className="nb-row nb-row--divider">
              <button
                type="button"
                className="nb-del"
                title="Remove this divider"
                onClick={() => {
                  const next = blocks.filter((x) => x.id !== b.id);
                  setBlocks(next.length ? next : [newBlock()]);
                  onDirty();
                }}
              >
                ×
              </button>
              <hr className="nb-hr" />
              {/* Keeps the ref map honest for a block with no editable line. */}
              <span ref={(el) => setRef(b.id, el as unknown as HTMLDivElement | null)} hidden />
            </div>
          );
        }

        // Read through canIndent, not the raw field: the server drops
        // the depth of a line that cannot carry one, and a screen that
        // kept drawing it would quietly disagree with the next reload.
        const depth = canIndent(b.type) ? indentOf(b) : 0;
        const isList = b.type === "bullet" || b.type === "number" || b.type === "todo";

        return (
          <div
            key={b.id}
            className={`nb-row nb-row--${b.type}${isList ? " nb-row--list" : ""}`}
            /* A list line is only as wide as its words, so its buttons
               can sit beside them. The blank paper to the right still
               has to put the caret on the line. */
            onMouseDown={isList ? (e) => {
              if (e.target !== e.currentTarget) return;
              e.preventDefault();
              focusWanted.current = { id: b.id, at: "end" };
              setBlocks(blocks.slice());
            } : undefined}
            /* An inline style rather than a class per depth: it is one
               number, and four classes that only differ by a padding
               is four things to keep in step with MAX_INDENT. */
            style={depth ? { marginLeft: depth * 26 } : undefined}
            data-indent={depth || undefined}
          >
            {b.type === "bullet" && (
              <span className="nb-marker" aria-hidden>{bulletAt(depth)}</span>
            )}
            {b.type === "number" && (
              <span className="nb-marker nb-marker--num" aria-hidden>
                {numberLabel(numberAt(blocks, i), depth)}
              </span>
            )}
            {b.type === "remind" && <span className="nb-marker nb-marker--rem" aria-hidden>⏰</span>}
            {b.type === "todo" && (
              <button
                type="button"
                role="checkbox"
                aria-checked={b.checked === true}
                className={`nb-check${b.checked ? " nb-check--on" : ""}`}
                onClick={() => patch(i, { checked: !b.checked })}
              >
                {b.checked ? "✓" : ""}
              </button>
            )}

            <div
              ref={(el) => setRef(b.id, el)}
              className={`nb-line nb-line--${b.type}${b.type === "todo" && b.checked ? " nb-line--done" : ""}`}
              contentEditable
              suppressContentEditableWarning
              spellCheck
              data-placeholder={i === 0 && blocks.length === 1 ? SPEC.p.hint : SPEC[b.type].hint}
              onBeforeInput={(e) => onBeforeInput(e, i)}
              onInput={(e) => onInput(i, e.currentTarget)}
              onKeyDown={(e) => onKeyDown(e, i)}
              onPaste={(e) => onPaste(e, i)}
              onBlur={() => { if (slash?.id === b.id) setSlash(null); }}
            />

            {isList && (canSub(i) || depth > 0) && (
              <div className="nb-subtools">
                {canSub(i) && (
                  <SubButton onPress={() => addSub(i)} title="Write a point under this one (Tab key)">
                    + Sub-point
                  </SubButton>
                )}
                {depth > 0 && (
                  <SubButton onPress={() => stepOut(i)} title="Move this line back out (Shift + Tab)">
                    ← Back
                  </SubButton>
                )}
              </div>
            )}

            {b.type === "remind" && (
              <RemindControl
                block={b}
                onSet={(remindAt, hasTime, repeat) => patch(i, { remindAt, hasTime, repeat })}
              />
            )}

            {slash?.id === b.id && (
              <div className="nb-slash">
                {slashHits(slash.q).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="nb-slash-item"
                    // mousedown, not click: click fires after blur, and
                    // by then the menu has closed itself.
                    onMouseDown={(e) => { e.preventDefault(); applySlash(i, t); }}
                  >
                    <span className="nb-slash-ico">{SPEC[t].icon}</span>
                    <span>{SPEC[t].label}</span>
                  </button>
                ))}
                {slashHits(slash.q).length === 0 && <div className="nb-slash-none">No block called that</div>}
              </div>
            )}
          </div>
        );
      })}

      {/* Clicking under the last line puts you at the end of the page,
          the way a sheet of paper behaves. */}
      <div
        className="nb-tail"
        onClick={() => {
          const last = blocks[blocks.length - 1];
          if (last && last.type !== "divider" && last.text === "") {
            focusWanted.current = { id: last.id, at: "end" };
            setBlocks(blocks.slice());
            return;
          }
          const fresh = newBlock();
          setBlocks([...blocks, fresh]);
          onDirty();
          focusWanted.current = { id: fresh.id, at: "start" };
        }}
      />
    </div>
  );
}

/** mousedown, not click, so the caret never leaves the line and a
 *  phone's keyboard stays up. The click branch is for a screen reader,
 *  which presses without a mouse (detail 0). */
function SubButton({
  onPress, title, children,
}: {
  onPress: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className="nb-subbtn"
      title={title}
      onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) onPress(); }}
      onClick={(e) => { if (e.detail === 0) onPress(); }}
    >
      {children}
    </button>
  );
}

/** The "/" menu's order. Numbered list leads because it is the one he
 *  reaches for; the rest keep the order they are declared in. */
const SLASH_ORDER: BlockType[] = ["number", ...BLOCK_TYPES.filter((t) => t !== "number")];

/**
 * Enter takes the first hit, so what a search BEGINS with goes ahead of
 * what merely contains it: "/t" is Text, not "Numbered lisT".
 */
function slashHits(q: string): BlockType[] {
  if (!q) return SLASH_ORDER;
  const label = (t: BlockType) => SPEC[t].label.toLowerCase();
  const starts = (t: BlockType) => label(t).startsWith(q) || t.startsWith(q);
  const hits = SLASH_ORDER.filter((t) => label(t).includes(q) || t.includes(q));
  return [...hits.filter(starts), ...hits.filter((t) => !starts(t))];
}
