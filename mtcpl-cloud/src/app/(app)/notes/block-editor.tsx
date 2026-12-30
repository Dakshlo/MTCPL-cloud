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

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  BLOCK_TYPES, MAX_INDENT, REPEATS, REPEAT_LABELS, bulletAt, canIndent,
  canMoveIn, canMoveOut, chipLabel, dayToInstant, depthOf, dmy, groupEnd,
  indentOf, instantToDay, instantToTime, isDay, isDone, isListType, isOverdue,
  lineStates, markDone, moveIn, moveOut, newBlock, nextPointAt, notDone,
  numberAt, numberLabel, parseRepeat, progressOf, stamped, todayInIndia, whenLabel,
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

/** How long after one Done before the next is believed. The line he
 *  pressed has moved and another has slid under the pointer, so the
 *  second half of a double click would finish somebody else's work. */
const DONE_AGAIN_MS = 500;

export function BlockEditor({
  blocks,
  setBlocks,
  onDirty,
  hideDone,
  setHideDone,
}: {
  blocks: Block[];
  setBlocks: (next: Block[]) => void;
  onDirty: () => void;
  /** Fold the done lines away (his own setting, saved with the font). */
  hideDone: boolean;
  setHideDone: (v: boolean) => void;
}) {
  const refs = useRef(new Map<string, HTMLDivElement>());
  // Which block to put the caret in after the next render, and where:
  // an end of it, or so many letters in.
  const focusWanted = useRef<{ id: string; at: "start" | "end" | number } | null>(null);
  const lastDone = useRef(0);
  /** Where every row was before a move, so it can be seen to travel. */
  const flip = useRef<Map<string, number> | null>(null);

  const states = lineStates(blocks);
  const progress = progressOf(blocks, states);
  const hidden = (i: number) => hideDone && states[i].finished;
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
    // hideDone too: a line unfolded again is a new, empty element.
  }, [blocks, hideDone]);

  /**
   * A moved line slides to its new place.
   *
   * Done sends a line to the top of its list, which on a long page is
   * off the screen. Without the slide it simply is not there any more,
   * and that reads as deleted.
   */
  const remember = () => {
    const at = new Map<string, number>();
    refs.current.forEach((el, id) => {
      const row = el.closest(".nb-row");
      if (row) at.set(id, row.getBoundingClientRect().top);
    });
    flip.current = at;
  };

  useLayoutEffect(() => {
    const was = flip.current;
    if (!was) return;
    flip.current = null;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    refs.current.forEach((el, id) => {
      const row = el.closest(".nb-row");
      const before = was.get(id);
      if (!row || before === undefined) return;
      const by = before - row.getBoundingClientRect().top;
      if (Math.abs(by) < 1) return;
      row.animate(
        [{ transform: `translateY(${by}px)` }, { transform: "none" }],
        { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" },
      );
    });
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
    const words = el.firstChild;
    if (typeof want.at === "number" && words) {
      range.setStart(words, Math.min(want.at, words.textContent?.length ?? 0));
      range.collapse(true);
    } else {
      range.collapse(want.at === "start" || want.at === 0);
    }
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

  /** The caret, or the selection, as two counts of letters. */
  const caretSpan = (el: HTMLElement | undefined, len: number): [number, number] => {
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return [len, len];
    const r = sel.getRangeAt(0);
    if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return [len, len];
    const upTo = (node: Node, off: number) => {
      const x = document.createRange();
      x.selectNodeContents(el);
      x.setEnd(node, off);
      return x.toString().length;
    };
    return [upTo(r.startContainer, r.startOffset), upTo(r.endContainer, r.endOffset)];
  };

  /** The next line up or down that can hold the caret: not a divider,
   *  and not a done line that is folded away. */
  const nextLine = (i: number, by: 1 | -1): number => {
    let k = i + by;
    while (blocks[k] && (blocks[k].type === "divider" || hidden(k))) k += by;
    return blocks[k] ? k : -1;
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
        next[i] = stamped({
          ...b, type: t, text: t === "divider" ? "" : rest, madeOn: undefined,
          ...(depth > 0 ? { indent: depth } : { indent: undefined }),
          ...(t === "todo" ? { checked: false } : {}),
          ...(t === "remind" ? {} : { remindAt: null, hasTime: false }),
        });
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
    // Only the FIRST words bring the date. A point from before dates,
    // or one whose date he took off, does not get today's for being
    // corrected.
    next[i] = b.text.trim() ? { ...b, text } : stamped({ ...b, text });
    setBlocks(next);
    onDirty();
  };

  const applySlash = (i: number, type: BlockType) => {
    const next = blocks.slice();
    next[i] = {
      ...next[i], type, text: "", madeOn: undefined,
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
    const carry = isListType(b.type);
    const depth = depthOf(b);
    if (carry && b.text.trim() === "" && !isDone(b)) {
      // An empty indented list line steps OUT before it gives up being
      // a list at all, so Enter walks back up the levels the way it
      // walked down them.
      if (depth > 0) { back(i); return; }
      patch(i, { type: "p", checked: undefined, madeOn: undefined });
      return;
    }
    const fresh = newBlock(carry ? b.type : "p", "", carry ? depth : 0);
    if (b.type === "todo") fresh.checked = false;
    const next = blocks.slice();
    const [from, to] = caretSpan(refs.current.get(b.id), b.text.length);

    // Enter at the head of a line that has words: room above it, and
    // the caret stays with the words.
    if (from === 0 && to === 0 && b.text && !isDone(b)) {
      next.splice(i, 0, fresh);
      setBlocks(next);
      onDirty();
      focusWanted.current = { id: b.id, at: "start" };
      return;
    }

    // In the middle of one, the rest of the words go down with it. A
    // done line is never cut in two: it is finished.
    if (!isDone(b)) {
      fresh.text = b.text.slice(to);
      // Words that were already written keep the day they were written.
      if (fresh.text.trim() && b.madeOn) fresh.madeOn = b.madeOn;
      next[i] = { ...b, text: b.text.slice(0, from) };
    }
    /**
     * The next POINT, not the next line.
     *
     * Put directly underneath, a new "3." after "2. vinay" landed
     * between vinay and vinay's own sub-points, and took them.
     */
    next.splice(carry ? nextPointAt(blocks, i) : i + 1, 0, fresh);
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
      made.push(stamped(made1));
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
   * Push a point in, or pull it back out, with everything under it.
   *
   * Tab and Shift+Tab, and the two arrows beside the words. The rules
   * for where a point may go are in lib/notes; a line may only ever be
   * one step deeper than the one above it, so depth is always
   * something you can see the reason for on screen.
   */
  const go = (i: number, next: Block[]) => {
    if (next === blocks) return;
    remember();
    setBlocks(next);
    onDirty();
    focusWanted.current = { id: blocks[i].id, at: "end" };
  };
  const forward = (i: number) => go(i, moveIn(blocks, i));
  const back = (i: number) => go(i, moveOut(blocks, i));

  /**
   * Done, and Not done.
   *
   * The caret lets go of the line first. Left in it, the page would
   * follow the line up to the top of a long list and he would have to
   * find his way back to the point he was on.
   */
  const setDone = (i: number, done: boolean) => {
    const b = blocks[i];
    if (!isListType(b.type) || isDone(b) === done) return;
    if (done && !b.text.trim()) return;
    const now = Date.now();
    if (now - lastDone.current < DONE_AGAIN_MS) return;
    lastDone.current = now;
    const el = refs.current.get(b.id);
    if (el && document.activeElement === el) el.blur();
    remember();
    setBlocks(markDone(blocks, i, done, new Date(now).toISOString()));
    onDirty();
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
    if (isDone(b)) return false;
    return b.text.trim() === "" ? canMoveIn(blocks, i) : depthOf(b) < MAX_INDENT;
  };

  const addSub = (i: number) => {
    const b = blocks[i];
    if (!canSub(i)) return;
    if (b.text.trim() === "") { forward(i); return; }
    const d = depthOf(b);
    const end = groupEnd(blocks, i);
    // Pressed twice: go back to the blank one waiting there, rather
    // than stacking up empty numbers.
    const last = blocks[end - 1];
    if (end - 1 > i && last.text.trim() === "" && depthOf(last) === d + 1) {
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
      if (e.shiftKey) back(i);
      else forward(i);
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) { setDone(i, !isDone(b)); return; }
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
      // A done line emptied of its words is only a tick; one press
      // takes the tick off, and the next treats it as any empty line.
      if (isDone(b)) {
        if (b.text === "") { e.preventDefault(); patch(i, notDone(b)); return; }
        if (depthOf(b) > 0) { e.preventDefault(); return; }
      }
      // An indented line steps out before anything else happens. The
      // alternative is that Backspace at the head of a sub-item
      // swallows it into the line above, which is never what somebody
      // tidying up an indent meant.
      if (depthOf(b) > 0) {
        e.preventDefault();
        back(i);
        focusWanted.current = { id: b.id, at: "start" };
        return;
      }
      // A styled empty line becomes a plain one before it is removed —
      // one Backspace to undo "make this a heading" is what a person
      // expects, and it saves them retyping the words.
      if (b.type !== "p" && b.text === "") {
        e.preventDefault();
        patch(i, { type: "p", checked: undefined, madeOn: undefined });
        return;
      }
      if (i > 0) {
        e.preventDefault();
        const prev = blocks[i - 1];
        const next = blocks.slice();
        if (prev.type === "divider") {
          // A divider has nowhere to show words. Joining onto one made
          // them disappear; take the divider away instead.
          next.splice(i - 1, 1);
          setBlocks(next);
          onDirty();
          focusWanted.current = { id: b.id, at: "start" };
          return;
        }
        if (hidden(i - 1)) {
          // Never join onto a line he cannot see. An empty line still
          // goes; one with words stays where it is.
          const k = nextLine(i, -1);
          if (b.text !== "" || k < 0) return;
          next.splice(i, 1);
          setBlocks(next);
          onDirty();
          focusWanted.current = { id: blocks[k].id, at: "end" };
          return;
        }
        // Joined onto a blank number, the words bring their own date.
        const both = { ...prev, text: prev.text + b.text };
        next[i - 1] = prev.text.trim() ? both : stamped({ ...both, madeOn: prev.madeOn ?? b.madeOn });
        next.splice(i, 1);
        setBlocks(next);
        onDirty();
        // Where the two halves met, which is where he was.
        focusWanted.current = { id: prev.id, at: prev.text.length };
      }
      return;
    }

    if (e.key === "ArrowUp" && caretAtStart(el)) {
      const k = nextLine(i, -1);
      if (k < 0) return;
      e.preventDefault();
      focusWanted.current = { id: blocks[k].id, at: "end" };
      setBlocks(blocks.slice());
      return;
    }
    if (e.key === "ArrowDown") {
      const len = (el.textContent ?? "").length;
      const atEnd = caretSpan(el, 0)[1] === len;
      const k = nextLine(i, 1);
      if (atEnd && k >= 0) {
        e.preventDefault();
        focusWanted.current = { id: blocks[k].id, at: "start" };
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
    <>
    {/* Only once something is done. A page of plain writing has no
        progress to report. */}
    {progress.done > 0 && (
      <div className="nb-prog">
        <span className="nb-prog-bar" aria-hidden>
          <i style={{ width: `${Math.round((progress.done / progress.all) * 100)}%` }} />
        </span>
        <span className="nb-prog-n">{progress.done} of {progress.all} done</span>
        <button type="button" className="nb-prog-btn" onClick={() => setHideDone(!hideDone)}>
          {hideDone ? "Show done" : "Hide done"}
        </button>
      </div>
    )}
    <div className="nb-doc">
      {blocks.map((b, i) => {
        if (hidden(i)) return null;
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
        const isList = isListType(b.type);
        const done = isDone(b);
        const { finished, kids, kidsDone } = states[i];
        // A blank number already shows the date it is about to get. A
        // point from before dates shows nothing and stays where it was.
        const dated = b.type === "number" && (!!b.madeOn || !b.text.trim());
        const doneOn = done ? dmy(instantToDay(b.doneAt)) : "";
        const canIn = isList && canMoveIn(blocks, i);
        const canOut = isList && canMoveOut(blocks, i);

        return (
          <div
            key={b.id}
            className={`nb-row nb-row--${b.type}${isList ? " nb-row--list" : ""}${
              done ? " nb-row--done" : finished ? " nb-row--under" : ""}${
              isList && kids > 0 && depth === 0 ? " nb-row--head" : ""}${
              doneOn || kidsDone > 0 ? " nb-row--note" : ""}${
              dated ? " nb-row--dated" : ""}`}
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
            style={depth ? { marginLeft: depth * 26, "--deep": `${depth * 26}px` } as React.CSSProperties : undefined}
            data-indent={depth || undefined}
          >
            {done && b.type !== "todo" && (
              <button
                type="button"
                className="nb-tick"
                title="Not done yet"
                aria-label="Done. Press if it is not done yet"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setDone(i, false)}
              >
                ✓
              </button>
            )}
            {b.type === "bullet" && !done && (
              <span className="nb-marker" aria-hidden>{bulletAt(depth)}</span>
            )}
            {b.type === "number" && !done && (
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
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setDone(i, !done)}
              >
                {b.checked ? "✓" : ""}
              </button>
            )}

            {dated && (b.madeOn ? (
              <MadeOn day={b.madeOn} onSet={(madeOn) => patch(i, { madeOn })} />
            ) : (
              <span className="nb-date nb-date--next" aria-hidden>{dmy(todayInIndia())}</span>
            ))}

            <div
              ref={(el) => setRef(b.id, el)}
              className={`nb-line nb-line--${b.type}${done ? " nb-line--done" : ""}`}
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

            {/* One quiet fact after the words: when it was finished, or
                how far along the points under it are. */}
            {doneOn ? (
              <span className="nb-note">done {doneOn}</span>
            ) : kidsDone > 0 && !finished && (
              <span className="nb-note" title={`${kidsDone} of the ${kids} under this are done`}>
                {kidsDone}/{kids} done
              </span>
            )}

            {isList && (
              <div className="nb-subtools">
                {(done || b.text.trim() !== "") && (
                  <SubButton
                    kind={done ? "undo" : "done"}
                    onPress={() => setDone(i, !done)}
                    title={done
                      ? "Open it again, back where it was"
                      : "Done: it goes to the top of this list (Ctrl + Enter)"}
                  >
                    {done ? "↺ Not done" : "✓ Done"}
                  </SubButton>
                )}
                {canSub(i) && (
                  <SubButton onPress={() => addSub(i)} title="Write a point under this one">
                    + Sub-point
                  </SubButton>
                )}
                {/* A pair that keeps its shape: the side that cannot
                    move greys out, so the other never jumps under the
                    pointer. */}
                {(canIn || canOut) && (
                  <span className="nb-subpair">
                    <SubButton off={!canOut} onPress={() => back(i)} title="Move this line back, to the left (Shift + Tab)">
                      ← Back
                    </SubButton>
                    <SubButton off={!canIn} onPress={() => forward(i)} title="Move this line in, to the right (Tab)">
                      Forward →
                    </SubButton>
                  </span>
                )}
                {b.type === "number" && !dated && !done && (
                  <SubButton onPress={() => patch(i, { madeOn: todayInIndia() })} title="Put today's date on this point. Press the date to change it">
                    + Date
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
          if (last && last.type !== "divider" && last.text === "" && !hidden(blocks.length - 1)) {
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
    </>
  );
}

/**
 * The day a point was written, and the way to put it right.
 *
 * A real date field lies over the words with nothing of its own to
 * see, so one press opens the browser's calendar on a laptop and the
 * phone's own wheel on a phone. Clearing it there takes the date off.
 */
function MadeOn({ day, onSet }: { day: string; onSet: (day: string | undefined) => void }) {
  return (
    <span className="nb-date" title="Written on this day. Press to change it">
      {dmy(day)}
      <input
        type="date"
        tabIndex={-1}
        value={day}
        aria-label={`Written on ${dmy(day)}. Change the date`}
        onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* older browser: it opens by itself */ } }}
        onChange={(e) => {
          const v = e.target.value;
          if (!v) onSet(undefined);
          else if (isDay(v)) onSet(v);
        }}
      />
    </span>
  );
}

/** mousedown, not click, so the caret never leaves the line and a
 *  phone's keyboard stays up. The click branch is for a screen reader,
 *  which presses without a mouse (detail 0). */
function SubButton({
  onPress, title, children, kind, off = false,
}: {
  onPress: () => void;
  title: string;
  children: React.ReactNode;
  kind?: "done" | "undo";
  /** Greyed, not disabled: a disabled button lets the press through to
   *  the page, which takes the caret away and the buttons with it. */
  off?: boolean;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`nb-subbtn${kind ? ` nb-subbtn--${kind}` : ""}`}
      title={title}
      aria-disabled={off || undefined}
      onMouseDown={(e) => { e.preventDefault(); if (e.button === 0 && !off) onPress(); }}
      onClick={(e) => { if (e.detail === 0 && !off) onPress(); }}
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
