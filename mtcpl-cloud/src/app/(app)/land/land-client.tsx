"use client";

/**
 * The Land board.
 *
 * One question runs the whole screen: where are the papers. So the
 * filter is the navigation — three pills with live counts, not a
 * dropdown you have to open to find out what is in it — and the
 * answer is repeated on every card as a colour down its left edge.
 */

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AREA_UNITS, type Custody } from "@/lib/land-access";
import { saveLandAction } from "./actions";
import { areaLine, whereLine, type Land } from "./_types";

type Filter = "all" | Custody;

export function LandClient({ land }: { land: Land[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);

  const counts = useMemo(
    () => ({
      all: land.length,
      hand: land.filter((l) => l.custody === "hand").length,
      bank: land.filter((l) => l.custody === "bank").length,
    }),
    [land],
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return land.filter((l) => {
      if (filter !== "all" && l.custody !== filter) return false;
      if (!needle) return true;
      // Name, khasra and village — the three things anybody would
      // type. Bank too, so "HDFC" finds everything they are holding.
      return [l.name, l.khasra_no, l.village, l.tehsil, l.district, l.bank_name, l.pledged_for]
        .some((v) => (v ?? "").toLowerCase().includes(needle));
    });
  }, [land, filter, q]);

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
          <button type="button" className="ld-add" onClick={() => setAdding(true)}>
            ＋ Add land
          </button>
        </div>
      </div>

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

      {adding && (
        <LandForm
          close={() => setAdding(false)}
          done={(id) => { setAdding(false); router.push(`/land/${id}`); }}
        />
      )}
    </div>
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

        <form onSubmit={submit}>
          {land && <input type="hidden" name="id" value={land.id} />}
          <div className="ld-form">
            <F wide label="Name" hint="what you call it on site">
              <input name="name" defaultValue={land?.name ?? ""} required autoFocus
                     placeholder="Kharkhoda 12 bigha" />
            </F>

            <F label="Khasra / Khata no.">
              <input name="khasra_no" defaultValue={land?.khasra_no ?? ""} />
            </F>
            <F label="Area">
              <div className="ld-pair">
                <input name="area_value" type="number" step="any" min="0"
                       defaultValue={land?.area_value ?? ""} placeholder="12" />
                <select name="area_unit" defaultValue={land?.area_unit ?? "bigha"}>
                  {AREA_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
            </F>

            <F label="Village"><input name="village" defaultValue={land?.village ?? ""} /></F>
            <F label="Tehsil"><input name="tehsil" defaultValue={land?.tehsil ?? ""} /></F>
            <F label="District"><input name="district" defaultValue={land?.district ?? ""} /></F>
            <F label="State"><input name="state" defaultValue={land?.state ?? ""} /></F>

            <F wide label="In whose name" hint="leave it blank if it is the company's">
              <input name="owner_name" defaultValue={land?.owner_name ?? ""} />
            </F>

            <F label="Registry no."><input name="registry_no" defaultValue={land?.registry_no ?? ""} /></F>
            <F label="Registry date">
              <input name="registry_date" type="date" defaultValue={land?.registry_date?.slice(0, 10) ?? ""} />
            </F>

            <F wide label="Notes">
              <textarea name="notes" defaultValue={land?.notes ?? ""}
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
