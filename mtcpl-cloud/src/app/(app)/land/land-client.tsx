"use client";

/**
 * The Land board.
 *
 * Two questions run the screen, and each gets its own navigation.
 *
 * WHERE IS IT — the place tree down the left: Rajasthan, and Pindwara
 * and Ajari inside it, exactly the way you walk into a notebook. Open
 * Pindwara and every Pindwara plot is there, its villages included.
 *
 * WHERE ARE ITS PAPERS — three pills with live counts, not a dropdown
 * you have to open to find out what is in it, and the answer repeated
 * on every card as a colour down its left edge.
 *
 * The two stack: Pindwara + With bank is "what of Pindwara's is at a
 * bank", which is the question somebody actually walks in asking.
 */

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AREA_UNITS, type Custody } from "@/lib/land-access";
import { saveLandAction } from "./actions";
import {
  ancestorsOf, buildPlaceTree, crumbsOf, isUnder, type PlaceNode,
} from "./_places";
import { areaLine, whereLine, type Land } from "./_types";

type Filter = "all" | Custody;

/**
 * Chrome's address autofill, off.
 *
 * The fields here are called village, district, state and name — the
 * exact words Chrome's address heuristic looks for — so opening the
 * form dropped a saved address card over the top of it, offering to
 * fill a plot's village with somebody's home town. autoComplete="off"
 * alone is famously ignored on address forms; an UNRECOGNISED token is
 * what Chrome actually honours, so each field gets its own.
 */
const noFill = (field: string) => ({
  autoComplete: `ld-${field}`,
  "data-1p-ignore": true,
  "data-lpignore": "true",
} as const);

export function LandClient({ land }: { land: Land[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  /** null = the whole register. */
  const [place, setPlace] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [treeShown, setTreeShown] = useState(false);

  const tree = useMemo(() => buildPlaceTree(land), [land]);

  // The place comes first: the pill counts have to describe what is in
  // front of you. Standing in Pindwara, "With bank · 2" means two of
  // Pindwara's, not two of Rajasthan's.
  const inPlace = useMemo(() => land.filter((l) => isUnder(l, place)), [land, place]);

  const counts = useMemo(
    () => ({
      all: inPlace.length,
      hand: inPlace.filter((l) => l.custody === "hand").length,
      bank: inPlace.filter((l) => l.custody === "bank").length,
    }),
    [inPlace],
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return inPlace.filter((l) => {
      if (filter !== "all" && l.custody !== filter) return false;
      if (!needle) return true;
      // Name, khasra and village — the three things anybody would
      // type. Bank too, so "HDFC" finds everything they are holding.
      return [l.name, l.khasra_no, l.village, l.tehsil, l.district, l.bank_name, l.pledged_for]
        .some((v) => (v ?? "").toLowerCase().includes(needle));
    });
  }, [inPlace, filter, q]);

  /** Walking into a place opens the folders above it too, so the tree
   *  shows you where you are rather than where you clicked. */
  const goPlace = (key: string | null) => {
    setPlace(key);
    setTreeShown(false);
    if (key) setOpen((s) => new Set([...s, ...ancestorsOf(key), key]));
  };

  const toggle = (key: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="ld-wrap">
      <div className="ld-head">
        <div>
          <div className="ld-title">🏞️ Land</div>
          <div className="ld-sub">
            The land we own, and where each one&apos;s papers are sitting.
          </div>
        </div>
        <div className="ld-head-right">
          {/* On a phone the tree would eat the screen before you saw a
              single card, so there it is a drawer. */}
          <button
            type="button"
            className="ld-btn ld-places-toggle"
            onClick={() => setTreeShown((v) => !v)}
            aria-expanded={treeShown}
          >
            📍 Places
          </button>
          <button type="button" className="ld-add" onClick={() => setAdding(true)}>
            ＋ Add land
          </button>
        </div>
      </div>

      <div className="ld-body">
        <aside className={`ld-tree${treeShown ? " ld-tree--open" : ""}`}>
          <div className="ld-tree-h">Places</div>
          <button
            type="button"
            className={`ld-node ld-node--root${place === null ? " ld-node--on" : ""}`}
            onClick={() => goPlace(null)}
          >
            <span className="ld-node-label">All land</span>
            <span className="ld-node-n">{land.length}</span>
          </button>
          {tree.length === 0 ? (
            <div className="ld-tree-empty">Add a plot and its village appears here.</div>
          ) : (
            tree.map((node) => (
              <TreeNode
                key={node.key}
                node={node}
                place={place}
                open={open}
                onPick={goPlace}
                onToggle={toggle}
              />
            ))
          )}
        </aside>

        <div className="ld-board">
      {place && (
        <div className="ld-crumbs">
          <button type="button" onClick={() => goPlace(null)}>All land</button>
          {crumbsOf(tree, place).map((c) => (
            <span key={c.key}>
              <span className="ld-crumb-sep" aria-hidden>›</span>
              <button type="button" onClick={() => goPlace(c.key)}>{c.label}</button>
            </span>
          ))}
          <button type="button" className="ld-crumb-x" onClick={() => goPlace(null)}>
            clear
          </button>
        </div>
      )}

      <div className="ld-filters">
        <Pill kind="all"  on={filter === "all"}  n={counts.all}  onClick={() => setFilter("all")}  label="All" />
        <Pill kind="hand" on={filter === "hand"} n={counts.hand} onClick={() => setFilter("hand")} label="In hand" />
        <Pill kind="bank" on={filter === "bank"} n={counts.bank} onClick={() => setFilter("bank")} label="With bank" />
        <input
          className="ld-search"
          placeholder="Search name, khasra, village, bank…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search the land register"
          {...noFill("search")}
        />
      </div>

      {shown.length === 0 ? (
        <div className="ld-empty">
          {land.length === 0
            ? "Nothing in the register yet. Press ＋ Add land to put the first one in."
            : "Nothing here matches."}
        </div>
      ) : (
        <div className="ld-grid">
          {shown.map((l) => (
            <Card key={l.id} l={l} go={() => router.push(`/land/${l.id}`)} />
          ))}
        </div>
      )}
        </div>
      </div>

      {adding && (
        <LandForm
          close={() => setAdding(false)}
          done={(id) => { setAdding(false); router.push(`/land/${id}`); }}
        />
      )}
    </div>
  );
}

/**
 * One folder in the place tree, and its children under it.
 *
 * The arrow and the name are two separate buttons on purpose: opening
 * Rajasthan to look inside it and standing in Rajasthan are different
 * intentions, and a tree that conflates them makes you undo one to get
 * the other.
 */
function TreeNode({
  node, place, open, onPick, onToggle,
}: {
  node: PlaceNode;
  place: string | null;
  open: Set<string>;
  onPick: (key: string) => void;
  onToggle: (key: string) => void;
}) {
  const isOpen = open.has(node.key);
  const hasKids = node.children.length > 0;

  return (
    <>
      <div
        className={`ld-node${place === node.key ? " ld-node--on" : ""}`}
        style={{ paddingLeft: 8 + node.depth * 13 }}
      >
        {hasKids ? (
          <button
            type="button"
            className="ld-node-arrow"
            onClick={() => onToggle(node.key)}
            aria-label={isOpen ? `Close ${node.label}` : `Open ${node.label}`}
            aria-expanded={isOpen}
          >
            {isOpen ? "▾" : "▸"}
          </button>
        ) : (
          <span className="ld-node-arrow ld-node-arrow--leaf" aria-hidden />
        )}
        <button type="button" className="ld-node-label" onClick={() => onPick(node.key)}>
          {node.label}
        </button>
        <span className="ld-node-n">{node.count}</span>
      </div>
      {isOpen &&
        node.children.map((k) => (
          <TreeNode
            key={k.key}
            node={k}
            place={place}
            open={open}
            onPick={onPick}
            onToggle={onToggle}
          />
        ))}
    </>
  );
}

function Pill({
  kind, on, n, label, onClick,
}: { kind: Filter; on: boolean; n: number; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`ld-fil ld-fil--${kind}${on ? " ld-fil--on" : ""}`}
      onClick={onClick}
      aria-pressed={on}
    >
      {kind !== "all" && <span className="ld-dot" aria-hidden />}
      {label}
      <span className="ld-fil-n">{n}</span>
    </button>
  );
}

function Card({ l, go }: { l: Land; go: () => void }) {
  const where = whereLine(l);
  const area = areaLine(l);
  return (
    <button type="button" className={`ld-card ld-card--${l.custody}`} onClick={go}>
      <div className="ld-name">{l.name}</div>
      {where && <div className="ld-where">{where}</div>}

      {(l.khasra_no || area) && (
        <div className="ld-facts">
          {l.khasra_no && <span className="ld-fact">Khasra <b>{l.khasra_no}</b></span>}
          {area && <span className="ld-fact"><b>{area}</b></span>}
        </div>
      )}

      {l.custody === "bank" && l.pledged_for && (
        <div className="ld-pledge">Pledged for <b>{l.pledged_for}</b></div>
      )}

      <div className="ld-foot">
        <span className={`ld-pill ld-pill--${l.custody}`}>
          {l.custody === "hand" ? "In hand" : `With ${l.bank_name || "a bank"}`}
        </span>
        <span className={`ld-docs${l.doc_count === 0 ? " ld-docs--none" : ""}`}>
          📄 {l.doc_count === 0 ? "no papers" : l.doc_count}
        </span>
      </div>
    </button>
  );
}

/**
 * Add or edit a piece of land.
 *
 * Custody is NOT in here. A new one starts in hand and only the move
 * button on the detail page can shift it, so every move leaves a line
 * in the history — see the note on saveLandAction.
 */
export function LandForm({
  land, close, done,
}: {
  land?: Land;
  close: () => void;
  done: (id: string) => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setErr(null);
    start(async () => {
      const r = await saveLandAction(fd);
      if (!r.ok) { setErr(r.error); return; }
      done(r.id);
    });
  };

  return (
    <div className="ld-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="ld-sheet">
        <h3>{land ? "Edit this land" : "Add land"}</h3>
        <p className="ld-lead">
          {land
            ? "Everything but where the papers are — that moves from the custody strip, so it leaves a record."
            : "It starts in our hands. Move it to a bank from its own page once it is in."}
        </p>

        <form onSubmit={submit} autoComplete="off">
          {land && <input type="hidden" name="id" {...noFill("id")} value={land.id} />}
          <div className="ld-form">
            <F wide label="Name" hint="what you call it on site">
              <input name="name" {...noFill("name")} defaultValue={land?.name ?? ""} required autoFocus
                     placeholder="Kharkhoda 12 bigha" />
            </F>

            <F label="Khasra / Khata no.">
              <input name="khasra_no" {...noFill("khasra_no")} defaultValue={land?.khasra_no ?? ""} />
            </F>
            <F label="Area">
              <div className="ld-pair">
                <input name="area_value" {...noFill("area_value")} type="number" step="any" min="0"
                       defaultValue={land?.area_value ?? ""} placeholder="12" />
                <select name="area_unit" {...noFill("area_unit")} defaultValue={land?.area_unit ?? "bigha"}>
                  {AREA_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
            </F>

            <F label="Village"><input name="village" {...noFill("village")} defaultValue={land?.village ?? ""} /></F>
            <F label="Tehsil"><input name="tehsil" {...noFill("tehsil")} defaultValue={land?.tehsil ?? ""} /></F>
            <F label="District"><input name="district" {...noFill("district")} defaultValue={land?.district ?? ""} /></F>
            <F label="State"><input name="state" {...noFill("state")} defaultValue={land?.state ?? ""} /></F>

            <F wide label="In whose name" hint="leave it blank if it is the company's">
              <input name="owner_name" {...noFill("owner_name")} defaultValue={land?.owner_name ?? ""} />
            </F>

            <F label="Registry no."><input name="registry_no" {...noFill("registry_no")} defaultValue={land?.registry_no ?? ""} /></F>
            <F label="Registry date">
              <input name="registry_date" {...noFill("registry_date")} type="date" defaultValue={land?.registry_date?.slice(0, 10) ?? ""} />
            </F>

            <F wide label="Notes">
              <textarea name="notes" {...noFill("notes")} defaultValue={land?.notes ?? ""}
                        placeholder="Boundaries, disputes, who to ask…" />
            </F>
          </div>

          {err && <div className="ld-err">{err}</div>}

          <div className="ld-sheet-foot">
            <button type="button" className="ld-btn ld-btn--quiet" onClick={close}>Cancel</button>
            <span className="ld-grow" />
            <button type="submit" className="ld-btn ld-btn--go" disabled={pending}>
              {pending ? "Saving…" : land ? "Save changes" : "Add it"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function F({
  label, hint, wide, children,
}: { label: string; hint?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`ld-f${wide ? " ld-f--wide" : ""}`}>
      <label>{label}{hint ? <span style={{ textTransform: "none", fontWeight: 500, opacity: 0.75 }}> — {hint}</span> : null}</label>
      {children}
    </div>
  );
}
