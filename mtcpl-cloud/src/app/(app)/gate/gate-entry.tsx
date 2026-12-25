"use client";

import Link from "next/link";
import { useState } from "react";

import type { GateCard, GateItem } from "@/lib/gate";
import { Icon } from "./gate-icons";

// The three ways one crossing is drawn: a line in the office's list, the
// office's detail beside it, and the plain card the gate keeper gets.

const IST = "Asia/Kolkata"; // the server renders in UTC
export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });
const fullDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short", year: "numeric" });

const word = (c: GateCard) => (c.direction === "out" ? "Exit" : "Entry");
/** After three minutes the read is not coming back. */
export const isReading = (c: GateCard) =>
  c.read_status === "pending" && Date.now() - Date.parse(c.created_at) < 180_000;

const short = (it: GateItem) => it.code ?? [it.qty, it.name].filter((x) => x !== null).join(" ");
function summary(c: GateCard): string {
  const all = c.items.map(short);
  return all.length > 3 ? `${all.slice(0, 3).join(", ")} +${all.length - 3} more` : all.join(", ");
}

type Chip = { tone: "warn" | "gold" | "ok" | "mute"; text: string };
function chipOf(c: GateCard): Chip | null {
  if (isReading(c)) return { tone: "mute", text: "Reading…" };
  if (c.problems.length) return { tone: "warn", text: "Check" };
  if (c.direction === "in") {
    const n = c.slip?.filter((l) => l.state === "back").length ?? 0;
    return n ? { tone: "ok", text: `${n} ${n === 1 ? "piece" : "pieces"} back` } : null;
  }
  if (!c.closed_at) {
    const d = Math.floor((Date.now() - Date.parse(c.moved_at)) / 86_400_000);
    return { tone: "gold", text: d < 1 ? "Outside" : `Outside ${d} ${d === 1 ? "day" : "days"}` };
  }
  // A sale is closed the moment it leaves; nothing "came back".
  return Date.parse(c.closed_at) === Date.parse(c.moved_at) ? null : { tone: "ok", text: "All back" };
}
const chip = (c: GateCard) => {
  const k = chipOf(c);
  return k ? <span className={`gt-chip gt-chip--${k.tone}`} suppressHydrationWarning>{k.text}</span> : null;
};

const badge = (c: GateCard) => (
  <span className={`gt-dir gt-dir--${c.direction}`}><Icon name={c.direction} size={20} /></span>
);

/** One line of the office's list. */
export function EntryRow({ c, on, onOpen }: { c: GateCard; on: boolean; onOpen: () => void }) {
  const cover = [...c.photos, ...c.goods].find((p) => p.url);
  const n = c.photos.length + c.goods.length;
  const line = [c.challan_no, summary(c)].filter(Boolean).join(" · ");
  return (
    <button type="button" className={`gt-line-row${on ? " gt-line-row--on" : ""}`} onClick={onOpen}
      aria-label={`${word(c)} ${clock(c.moved_at)} ${c.party ?? ""}`}>
      {badge(c)}
      <span className="gt-line-main">
        <span className="gt-line-top">
          <span className="gt-line-party">{c.party ?? word(c)}</span>
          {chip(c)}
        </span>
        <span className="gt-line-sub">{line || (isReading(c) ? "Photo received" : "Nothing could be read")}</span>
      </span>
      <span className="gt-line-time">{clock(c.moved_at)}</span>
      <span className="gt-line-pic">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {cover?.url ? <img src={cover.url} alt="" loading="lazy" /> : <Icon name="camera" size={16} />}
        {n > 1 ? <span>{n}</span> : null}
      </span>
    </button>
  );
}

/** What the gate keeper sees: his photo, the time, and a ✓ or a ?. */
export function KeeperCard({ c, onZoom, onRemove, busy }: {
  c: GateCard; onZoom: (url: string) => void; onRemove: (() => void) | null; busy: boolean;
}) {
  const ok = c.slip?.length ? c.slip.filter((l) => l.state === "back").length : 0;
  const no = c.slip?.length ? c.slip.length - ok : 0;
  const reading = isReading(c);
  return (
    <div className={`gt-kc gt-kc--${c.direction}`}>
      <div className="gt-kc-head">
        {badge(c)}
        <span className="gt-kc-main">
          <span className="gt-kc-time">{clock(c.moved_at)}</span>
          {c.party ? <span className="gt-kc-party">{c.party}</span> : null}
        </span>
        <span className="gt-score" suppressHydrationWarning>
          {reading ? <span className="gt-dots" role="status" aria-label="Reading the photo"><i /><i /><i /></span> : (
            <>
              {ok || (!no && c.items.length) ? <span className="gt-score-ok">✓{ok ? ` ${ok}` : ""}</span> : null}
              {no || !c.items.length ? <span className="gt-score-no">?{no ? ` ${no}` : ""}</span> : null}
            </>
          )}
        </span>
      </div>
      <div className="gt-kc-foot">
        <span className="gt-shots">
          {[...c.photos, ...c.goods].map((p) => p.url ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img key={p.path} className="gt-shot" src={p.url} alt="Photo" loading="lazy" onClick={() => onZoom(p.url!)} />
          ) : null)}
        </span>
        {onRemove ? <button type="button" className="gt-act gt-act--red" disabled={busy} onClick={onRemove}>Remove</button> : null}
      </div>
    </div>
  );
}

export type EntryDoes = {
  correct: () => void; ok: () => void; reread: () => void;
  returned: (v: boolean) => void; remove: (() => void) | null;
  zoom: (url: string) => void; close: () => void;
};

/** The office's view of one crossing: the photo, and what was read off it. */
export function EntryDetail({ c, busy, does }: { c: GateCard; busy: boolean; does: EntryDoes }) {
  const pics = [
    ...c.photos.map((p) => ({ ...p, kind: c.direction === "in" ? "Paper" : "Challan" })),
    ...c.goods.map((p) => ({ ...p, kind: "Items" })),
  ].filter((p) => p.url);
  const [at, setAt] = useState(0);
  const pic = pics[Math.min(at, pics.length - 1)];
  const doubt = (c.slip ?? []).filter((l) => l.state !== "back");
  const facts = [["Challan", c.challan_no], ["Vehicle", c.vehicle_no], ["Reason", c.purpose], ["Note", c.note]]
    .filter((f): f is [string, string] => !!f[1]);

  return (
    <>
      <div className="gt-d-head">
        <button type="button" className="gt-icon gt-d-close" aria-label="Close" onClick={does.close}><Icon name="back" /></button>
        {badge(c)}
        <div className="gt-d-title">
          <b>{c.party ?? word(c)}</b>
          <span>{c.party ? `${word(c)} · ` : ""}{fullDay(c.moved_at)}, {clock(c.moved_at)}{c.by_name ? ` · ${c.by_name}` : ""}</span>
        </div>
        {chip(c)}
      </div>

      <div className="gt-d-body">
        {c.problems.length && !isReading(c) ? (
          <div className="gt-d-warn">
            <div className="gt-d-warn-t"><Icon name="warn" /> Please check</div>
            <ul>{c.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
            <div className="gt-d-btns">
              <button type="button" className="gt-btn gt-btn--main" disabled={busy} onClick={does.correct}>Correct it</button>
              <button type="button" className="gt-btn" disabled={busy} onClick={does.ok}>It is fine</button>
            </div>
          </div>
        ) : null}

        {pic ? (
          <div className="gt-d-pics">
            <button type="button" className="gt-d-pic" onClick={() => does.zoom(pic.url!)} aria-label="Make the photo bigger">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={pic.url!} alt={`${pic.kind} photo`} />
              <span>{pic.kind}</span>
            </button>
            {pics.length > 1 ? (
              <div className="gt-d-strip">
                {pics.map((p, i) => (
                  <button key={p.path} type="button" className={p === pic ? "on" : ""} aria-label={`${p.kind} photo ${i + 1}`} onClick={() => setAt(i)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url!} alt="" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : <div className="gt-d-none"><Icon name="camera" /> No photo</div>}

        {c.items.length || doubt.length ? (
          <section>
            <h3>{c.direction === "out" ? "Went out" : "Came back"}</h3>
            <div className="gt-d-items">
              {c.items.map((it, i) => (
                <div key={i}>
                  <b>{it.code ?? `${it.qty ?? "?"}${it.unit ? ` ${it.unit}` : ""}`}</b>
                  <span>{it.name}{it.remark ? <small> · {it.remark}</small> : null}</span>
                </div>
              ))}
              {doubt.map((l, i) => (
                <div key={`q${i}`} className="gt-d-doubt"><b>{l.read}</b><span>Not clear</span></div>
              ))}
            </div>
          </section>
        ) : null}

        {facts.length ? (
          <section>
            <h3>Details</h3>
            <dl className="gt-d-facts">
              {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
          </section>
        ) : null}
      </div>

      <div className="gt-d-foot">
        {c.challan_id ? <Link className="gt-btn" href={`/gate/challans/${c.challan_id}`}>Open challan</Link> : null}
        <button type="button" className="gt-btn" disabled={busy} onClick={does.correct}>Correct</button>
        {!isReading(c) && (c.read_status !== "done" || (c.direction === "in" && c.problems.length)) ? (
          <button type="button" className="gt-btn" disabled={busy} onClick={does.reread}>Read again</button>
        ) : null}
        {c.direction === "out" && !c.challan_id ? (
          <button type="button" className="gt-btn" disabled={busy} onClick={() => does.returned(!c.closed_at)}>
            {c.closed_at ? "Not returned" : "Mark returned"}
          </button>
        ) : null}
        <span className="gt-gap" />
        {does.remove ? <button type="button" className="gt-act gt-act--red" disabled={busy} onClick={does.remove}>Remove</button> : null}
      </div>
    </>
  );
}
