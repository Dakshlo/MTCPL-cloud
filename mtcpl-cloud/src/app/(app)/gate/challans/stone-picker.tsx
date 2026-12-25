"use client";

import { useEffect, useState } from "react";

import { searchStonesAction, type Stone } from "./actions";

/** Search slab codes and press the ones going out (mig 253). */
export function StonePicker({ chosen, onAdd }: { chosen: string[]; onAdd: (s: Stone[]) => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ q: string; stones: Stone[]; more: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const needle = q.trim();
  useEffect(() => {
    if (needle.length < 2) return;
    let stale = false;
    const t = setTimeout(async () => {
      try {
        const r = await searchStonesAction(needle);
        if (stale) return;
        setErr(r.ok ? null : r.error);
        if (r.ok) setRes({ q: needle, stones: r.stones, more: r.more });
      } catch {
        if (!stale) setErr("No connection. Try again.");
      }
    }, 220);
    return () => { stale = true; clearTimeout(t); };
  }, [needle]);

  const open = needle.length >= 2;
  const free = open && res ? res.stones.filter((s) => !s.why && !chosen.includes(s.code)) : [];

  return (
    <div className="gc-pick">
      <input aria-label="Search slab code" placeholder="Search code or name: 0566-19, ROHTAK JALI" value={q}
        autoCapitalize="characters" autoCorrect="off" spellCheck={false}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault(); // Enter must never make the challan
          // Only when there is no doubt which one.
          if (free.length === 1 && res?.q === needle) { onAdd(free); setQ(""); }
        }} />
      {err ? <div className="gc-err">{err}</div> : null}
      {open && res ? (
        <div className="gc-found">
          {free.length > 1 ? (
            <button type="button" className="gc-found-all" onClick={() => onAdd(free)}>Add all {free.length} shown</button>
          ) : null}
          {res.stones.map((s) => {
            const on = chosen.includes(s.code);
            return (
              <button key={s.code} type="button" className="gc-found-row" disabled={!!s.why || on} onClick={() => onAdd([s])}>
                <span className="gc-code">{s.code}</span>
                <span className="gc-stone-n">{s.name}{s.size ? <span className="gc-sub"> · {s.size}</span> : null}</span>
                <span className={s.why ? "gc-late" : "gc-sub"}>{on ? "✓ Added" : (s.why ?? s.stage)}</span>
              </button>
            );
          })}
          {!res.stones.length ? <div className="gc-hint" style={{ padding: 12 }}>No slab matches.</div> : null}
          {res.more ? <div className="gc-hint" style={{ padding: 12 }}>There are more. Type more of the code.</div> : null}
        </div>
      ) : null}
    </div>
  );
}
