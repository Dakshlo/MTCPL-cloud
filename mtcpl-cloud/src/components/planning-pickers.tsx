"use client";

/**
 * The two lists on 3D Cut Planning: stock blocks and required slabs.
 *
 * Paresh, Dec 2026: "add search on this page for both block and slabs."
 *
 * Both lists scroll inside their own box, so the Generate button stays
 * where it is however long the stock gets. That replaced a Hide/Show
 * switch, which existed only because 700 blocks pushed the button away.
 *
 * SEARCHING NEVER CHANGES WHAT IS TICKED. A plan uses everything ticked,
 * seen or not, so narrowing the list has to be harmless. To plan with only
 * what was found there is a button that says exactly that.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BlockMiniPreview, SlabMiniPreview } from "@/components/stone-previews";
import type { StoneTypeDef } from "@/lib/stone-utils";
import type { BlockRow, SlabRow } from "@/lib/planning/packing";
import { search, type Findable } from "@/lib/planning/search";
import {
  FACILITIES, YARDS_BY_FACILITY, facilityLabel, facilityOfYard, yardLabel, type Facility,
} from "@/lib/yards";

const blockAs = (b: BlockRow): Findable => ({
  id: b.id,
  words: [b.stone, yardLabel(b.yard), b.category, b.quality ? `Grade ${b.quality}` : null],
  sides: [b.length_ft, b.width_ft, b.height_ft],
});

const slabAs = (s: SlabRow): Findable => ({
  id: s.id,
  words: [s.label, s.temple, s.stone, s.quality ? `Grade ${s.quality}` : null, s.priority ? "urgent" : null],
  sides: [s.length_ft, s.width_ft, s.thickness_ft],
});

const yardName = (y: number) => yardLabel(y).replace(" (RIICO)", "");

const FIRST = 80;

function SearchBox({ value, onChange, placeholder, label }: {
  value: string; onChange: (v: string) => void; placeholder: string; label: string;
}) {
  return (
    <div className="pk-search">
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" />
      </svg>
      <input
        type="text" inputMode="search" autoComplete="off" spellCheck={false}
        value={value} placeholder={placeholder} aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && value) { e.preventDefault(); onChange(""); } }}
      />
      {value && <button type="button" onClick={() => onChange("")} aria-label="Clear search">✕</button>}
    </div>
  );
}

function TickRow({ on, onToggle, urgent, preview, title, tags, sub }: {
  on: boolean; onToggle: () => void; urgent?: boolean;
  preview: ReactNode; title: ReactNode; tags: ReactNode; sub: ReactNode;
}) {
  return (
    <label className={`pk-row${on ? "" : " off"}${urgent ? " urgent" : ""}`}>
      <input type="checkbox" className="plan-check" checked={on} onChange={onToggle} />
      {preview}
      <span className="pk-what">
        <span className="pk-title">{title}{tags}</span>
        <span className="pk-sub">{sub}</span>
      </span>
    </label>
  );
}

/** Tick / untick, for everything shown or, while searching, what was found. */
function TickTools({ found, searching, onTick, onUntick, onOnly }: {
  found: number; searching: boolean; onTick: () => void; onUntick: () => void; onOnly: () => void;
}) {
  if (searching && found === 0) return null;
  return (
    <div className="pk-tools">
      {searching ? (
        <>
          <span className="pk-found">{found} found</span>
          <button type="button" className="strong" onClick={onOnly}>Use only {found === 1 ? "this" : `these ${found}`}</button>
          <button type="button" onClick={onTick}>Tick</button>
          <button type="button" onClick={onUntick}>Untick</button>
        </>
      ) : (
        <>
          <button type="button" onClick={onTick}>Tick all</button>
          <button type="button" onClick={onUntick}>Untick all</button>
        </>
      )}
    </div>
  );
}

const plus = (a: Set<string>, ids: string[]) => new Set([...a, ...ids]);
const minus = (a: Set<string>, ids: string[]) => { const n = new Set(a); for (const i of ids) n.delete(i); return n; };
const flip = (a: Set<string>, id: string) => (a.has(id) ? minus(a, [id]) : plus(a, [id]));

type SetIds = (fn: (prev: Set<string>) => Set<string>) => void;

export function BlocksPicker({
  all, usable, ticked, setTicked, facility, onFacility, yards, setYards, stoneTypes,
}: {
  /** Every free block, both sites. */
  all: BlockRow[];
  /** The ones in this site's ticked yards: what a plan may use. */
  usable: BlockRow[];
  ticked: Set<string>;
  setTicked: SetIds;
  facility: Facility;
  onFacility: (f: Facility) => void;
  yards: Set<number>;
  setYards: (s: Set<number>) => void;
  stoneTypes?: StoneTypeDef[];
}) {
  const [q, setQ] = useState("");
  const [room, setRoom] = useState(FIRST);
  const box = useRef<HTMLDivElement>(null);
  const searching = q.replace(/[\s,]/g, "") !== "";

  const found = useMemo(() => search(q, usable, blockAs), [q, usable]);
  // Nothing here, but it exists: say where, instead of "not found".
  const elsewhere = useMemo(() => {
    if (!searching || found.length > 0) return null;
    const here = new Set(usable.map((b) => b.id));
    return search(q, all.filter((b) => !here.has(b.id)), blockAs)[0] ?? null;
  }, [q, searching, found, usable, all]);

  useEffect(() => { setRoom(FIRST); box.current?.scrollTo({ top: 0 }); }, [q, facility]);

  const ids = found.map((b) => b.id);
  const on = usable.reduce((n, b) => n + (ticked.has(b.id) ? 1 : 0), 0);
  const otherSite = elsewhere ? facilityOfYard(elsewhere.yard) : facility;

  return (
    <section className="page-card pk-card">
      <header className="pk-head">
        <h2>Stock blocks</h2>
        <span><b>{on}</b> of {usable.length} ticked</span>
      </header>

      <SearchBox value={q} onChange={setQ} label="Search blocks" placeholder="Search block, stone or size" />

      <div className="pk-where">
        <div className="pk-site" role="group" aria-label="Site">
          {FACILITIES.map((f) => (
            <button key={f} type="button" aria-pressed={f === facility} onClick={() => onFacility(f)}
              title="A plan uses blocks from one site only">
              {facilityLabel(f)}
            </button>
          ))}
        </div>
        {YARDS_BY_FACILITY[facility].map((y) => (
          <button key={y} type="button" className="pk-yard" aria-pressed={yards.has(y)}
            onClick={() => { const n = new Set(yards); if (!n.delete(y)) n.add(y); setYards(n); }}>
            {yardName(y)}
          </button>
        ))}
        <button type="button" className="pk-link"
          onClick={() => setYards(new Set(yards.size === YARDS_BY_FACILITY[facility].length ? [] : YARDS_BY_FACILITY[facility]))}>
          {yards.size === YARDS_BY_FACILITY[facility].length ? "No yards" : "All yards"}
        </button>
      </div>

      <TickTools found={found.length} searching={searching}
        onTick={() => setTicked((p) => plus(p, ids))}
        onUntick={() => setTicked((p) => minus(p, ids))}
        onOnly={() => setTicked(() => new Set(ids))} />

      <div className="pk-list" ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (room < found.length && el.scrollHeight - el.scrollTop - el.clientHeight < 600) setRoom(room + FIRST);
        }}>
        {found.slice(0, room).map((b) => {
          const sized = Number(b.length_ft) > 0 && Number(b.width_ft) > 0 && Number(b.height_ft) > 0;
          return (
            <TickRow key={b.id} on={ticked.has(b.id)} onToggle={() => setTicked((p) => flip(p, b.id))}
              preview={<BlockMiniPreview stone={b.stone} stoneTypes={stoneTypes} />}
              title={<strong>{b.id}</strong>}
              tags={<>
                <i>{yardName(b.yard)}</i>
                {b.quality && <i className={b.quality === "A" ? "good" : "warn"}>Grade {b.quality}</i>}
              </>}
              sub={sized
                ? <>{b.stone} · <b>{b.length_ft} × {b.width_ft} × {b.height_ft} in</b></>
                : <>{b.stone} · no size entered, so it can&apos;t be planned</>} />
          );
        })}
        {found.length === 0 && (
          <div className="pk-none">
            {elsewhere ? (
              <>
                <p><b>{elsewhere.id}</b> is in {yardLabel(elsewhere.yard)}, which is not in this plan.</p>
                <button type="button" onClick={() => {
                  if (otherSite !== facility) onFacility(otherSite);
                  else setYards(new Set([...yards, Number(elsewhere.yard)]));
                }}>
                  {otherSite !== facility ? `Switch to ${facilityLabel(otherSite)}` : `Turn on ${yardLabel(elsewhere.yard)}`}
                </button>
              </>
            ) : searching ? (
              <p>No free block matches &ldquo;{q.trim()}&rdquo;. It may already be planned or cut. Find ID at the top will tell you.</p>
            ) : (
              <p>{yards.size === 0 ? "Turn on a yard to see its blocks." : "No free blocks in these yards."}</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export function SlabsPicker({ slabs, others, ticked, setTicked, colour, onAdd, adding, stoneTypes }: {
  /** The slabs sent to this plan. */
  slabs: SlabRow[];
  /** Open slabs that were not sent; found by search and added one by one. */
  others: SlabRow[];
  ticked: Set<string>;
  setTicked: SetIds;
  colour: (id: string) => string;
  onAdd: (id: string) => void;
  adding: boolean;
  stoneTypes?: StoneTypeDef[];
}) {
  const [q, setQ] = useState("");
  const searching = q.replace(/[\s,]/g, "") !== "";
  const found = useMemo(() => search(q, slabs, slabAs), [q, slabs]);
  const extra = useMemo(() => (searching ? search(q, others, slabAs) : []), [q, searching, others]);

  const temples = useMemo(() => {
    const m = new Map<string, SlabRow[]>();
    for (const s of found) { const l = m.get(s.temple); if (l) l.push(s); else m.set(s.temple, [s]); }
    // Searching keeps the nearest id on top; otherwise temples run A to Z.
    return searching ? [...m] : [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [found, searching]);

  const ids = found.map((s) => s.id);
  const on = slabs.reduce((n, s) => n + (ticked.has(s.id) ? 1 : 0), 0);
  const size = (s: SlabRow) => <>{s.label ? `${s.label} · ` : ""}<b>{s.length_ft} × {s.width_ft} × {s.thickness_ft} in</b></>;
  const tags = (s: SlabRow) => <>
    {s.priority && <i className="bad">Urgent</i>}
    {s.stone && <i>{s.stone}</i>}
    {s.quality && <i className={s.quality === "A" ? "good" : "warn"}>Grade {s.quality}</i>}
  </>;

  return (
    <section className="page-card pk-card">
      <header className="pk-head">
        <h2>Required slabs</h2>
        <span><b>{on}</b> of {slabs.length} ticked</span>
      </header>

      <SearchBox value={q} onChange={setQ} label="Search slabs" placeholder="Search slab, temple or size" />

      <TickTools found={found.length} searching={searching}
        onTick={() => setTicked((p) => plus(p, ids))}
        onUntick={() => setTicked((p) => minus(p, ids))}
        onOnly={() => setTicked(() => new Set(ids))} />

      <div className="pk-list">
        {temples.map(([temple, list]) => (
          <div key={temple} className="pk-group">
            <h3>{temple}<span>{list.length}</span></h3>
            {list.map((s) => (
              <TickRow key={s.id} on={ticked.has(s.id)} urgent={s.priority}
                onToggle={() => setTicked((p) => flip(p, s.id))}
                preview={<SlabMiniPreview accent={colour(s.id)} stone={s.stone} stoneTypes={stoneTypes} />}
                title={<strong style={{ color: colour(s.id) }}>{s.id}</strong>} tags={tags(s)} sub={size(s)} />
            ))}
          </div>
        ))}
        {found.length === 0 && (
          <div className="pk-none">
            <p>{!searching ? "No slabs in this plan."
              : extra.length ? <>Not in this plan yet. You can add it below.</>
              : <>No open slab matches &ldquo;{q.trim()}&rdquo;.</>}</p>
          </div>
        )}
        {extra.length > 0 && (
          <div className="pk-group">
            <h3>Open, but not in this plan<span>{extra.length}</span></h3>
            {extra.slice(0, 20).map((s) => (
              <div key={s.id} className="pk-row extra">
                <SlabMiniPreview accent={colour(s.id)} stone={s.stone} stoneTypes={stoneTypes} />
                <span className="pk-what">
                  <span className="pk-title"><strong>{s.id}</strong>{tags(s)}</span>
                  <span className="pk-sub">{s.temple} · {size(s)}</span>
                </span>
                <button type="button" disabled={adding} onClick={() => onAdd(s.id)}>+ Add</button>
              </div>
            ))}
            {extra.length > 20 && <p className="pk-more">{extra.length - 20} more. Type a little more to narrow it down.</p>}
          </div>
        )}
      </div>
    </section>
  );
}

export function PickerStyles() {
  return (
    <style>{`
.pk-page { margin: 0 0 16px; }
.pk-page h1 { font-size: 24px; font-weight: 700; margin: 0; letter-spacing: -.01em; }
.pk-page p { margin: 4px 0 0; font-size: 13.5px; color: var(--muted); }
.pk-card { padding: 18px 18px 14px; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.pk-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.pk-head h2 { margin: 0; font-size: 16px; font-weight: 700; }
.pk-head span { font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
.pk-head span b { color: var(--text); }
.pk-search { position: relative; color: var(--muted); }
.pk-search svg { position: absolute; left: 13px; top: 50%; transform: translateY(-50%); pointer-events: none; }
.pk-search input { width: 100%; height: 44px; margin: 0; padding: 0 44px 0 40px; font-size: 16px; color: var(--text);
  background: var(--bg); border: 1px solid var(--border); border-radius: 10px; }
.pk-search input:focus { outline: none; border-color: var(--gold); box-shadow: 0 0 0 3px color-mix(in srgb, var(--gold) 22%, transparent); }
.pk-search button { position: absolute; right: 4px; top: 4px; width: 36px; height: 36px; border: 0; border-radius: 8px;
  background: transparent; color: var(--muted); font-size: 14px; cursor: pointer; }
.pk-where, .pk-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pk-site { display: inline-flex; padding: 2px; margin-right: 6px; border: 1px solid var(--border); border-radius: 9px; background: var(--bg); }
.pk-site button { height: 30px; padding: 0 14px; border: 0; border-radius: 7px; background: transparent; color: var(--muted);
  font-size: 12.5px; font-weight: 700; cursor: pointer; }
.pk-site button[aria-pressed=true] { background: var(--gold); color: #2D2410; }
.pk-yard { height: 32px; padding: 0 11px; border: 1px solid var(--border); border-radius: 8px; background: transparent;
  color: var(--muted); font-size: 12.5px; font-weight: 600; cursor: pointer; }
.pk-yard[aria-pressed=true] { border-color: var(--gold); color: var(--text); background: color-mix(in srgb, var(--gold) 14%, transparent); }
.pk-link { height: 32px; padding: 0 8px; border: 0; background: transparent; color: var(--gold-dark); font-size: 12.5px; font-weight: 600; cursor: pointer; }
.pk-tools { min-height: 32px; }
.pk-tools button, .pk-none button, .pk-row.extra button { height: 32px; padding: 0 12px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--surface); color: var(--text); font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.pk-tools button:hover, .pk-none button:hover, .pk-row.extra button:hover { border-color: var(--gold); }
.pk-tools button.strong, .pk-none button, .pk-row.extra button { border-color: var(--gold); background: color-mix(in srgb, var(--gold) 16%, var(--surface)); }
.pk-found { font-size: 13px; font-weight: 700; margin-right: 4px; }
.pk-list { height: min(56vh, 520px); min-height: 260px; overflow-y: auto; overscroll-behavior: contain;
  border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.pk-row { display: flex; align-items: center; gap: 12px; padding: 10px 14px; margin: 0; min-height: 58px; cursor: pointer;
  border-bottom: 1px solid var(--border-light, var(--border)); font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--text); }
.pk-row:hover { background: color-mix(in srgb, var(--gold) 7%, transparent); }
.pk-row.off > :not(input):not(button) { opacity: .5; }
.pk-row.urgent { box-shadow: inset 3px 0 0 #DC2626; }
.pk-row.extra { cursor: default; }
.pk-row .plan-check { width: 18px; height: 18px; margin: 0; }
.pk-what { flex: 1; min-width: 0; display: block; }
.pk-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 14.5px; line-height: 1.3; }
.pk-title strong { font-weight: 700; }
.pk-title i { font-style: normal; font-size: 11px; font-weight: 600; line-height: 18px; padding: 0 7px; border-radius: 5px;
  color: var(--muted); background: var(--bg); border: 1px solid var(--border); }
.pk-title i.good { color: #15803d; } .pk-title i.warn { color: #b45309; }
.pk-title i.bad { color: #DC2626; border-color: rgba(220,38,38,.35); }
.pk-sub { display: block; margin-top: 2px; font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }
.pk-sub b { font-weight: 600; color: var(--text); white-space: nowrap; }
.pk-group h3 { position: sticky; top: 0; z-index: 1; display: flex; justify-content: space-between; gap: 10px; margin: 0; padding: 7px 14px;
  font-size: 12px; font-weight: 700; color: var(--muted); background: var(--bg); border-bottom: 1px solid var(--border); }
.pk-group h3 span { font-weight: 600; font-variant-numeric: tabular-nums; }
.pk-none { padding: 34px 22px; text-align: center; color: var(--muted); font-size: 13.5px; }
.pk-none p { margin: 0 0 12px; } .pk-none p b { color: var(--text); }
.pk-more { margin: 0; padding: 12px 14px; font-size: 12.5px; color: var(--muted); }
.pk-go { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; padding: 14px 18px; }
.pk-kerf { display: inline-flex; align-items: center; gap: 9px; margin: 0; font-size: 13.5px; font-weight: 600; color: var(--text);
  text-transform: none; letter-spacing: 0; }
.pk-kerf input { width: 76px; height: 40px; margin: 0; padding: 0 10px; font-size: 15px; text-align: center; }
.pk-sum { flex: 1; min-width: 190px; font-size: 13.5px; color: var(--muted); }
.pk-sum b { color: var(--text); } .pk-sum em { font-style: normal; color: #b45309; font-weight: 600; }
.pk-go .primary-button { height: 46px; padding: 0 24px; font-size: 15px; font-weight: 700; }
.pk-go .primary-button:disabled { opacity: .45; cursor: not-allowed; }
@media (max-width: 760px) {
  .pk-card { padding: 14px 12px 12px; }
  .pk-list { height: min(60vh, 460px); }
  .pk-go .primary-button { width: 100%; }
}
`}</style>
  );
}
