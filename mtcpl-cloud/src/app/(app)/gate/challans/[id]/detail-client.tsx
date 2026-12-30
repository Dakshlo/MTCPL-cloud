"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  cameAt, challanState, isOwnCode, istDay, itemText, sheetNo, tally,
  type GateCard, type GateChallan, type GateReturn,
} from "@/lib/gate";
import { cancelChallanAction, enterSheetAction, setLeftAction, undoReturnAction, type SheetDay } from "../actions";
import { ChallanStyles } from "../challan-styles";
import { STATE_LABEL } from "../state-label";

const when = (d: string) =>
  new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const day = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const short = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });

type Pile = "back" | "broken" | "missing";
const PILES: { id: Pile; label: string }[] = [
  { id: "back", label: "Came back" },
  { id: "broken", label: "Broken" },
  { id: "missing", label: "Missing" },
];
/** What is being entered for one line, and the date stamped beside it. */
type Mark = Record<Pile, string> & { on: string };
const NONE: Mark = { back: "", broken: "", missing: "", on: "" };

export function ChallanDetail({
  challan: c, returns, moves, names,
}: { challan: GateChallan; returns: GateReturn[]; moves: GateCard[]; names: Record<string, string> }) {
  const router = useRouter();
  const t = tally(c.items, returns);
  const state = challanState(c);
  const label = (i: number) => (c.items[i].code ? <><span className="gc-code">{c.items[i].code}</span> {c.items[i].name}</> : c.items[i].name);
  const unit = (i: number) => (c.items[i].unit ? ` ${c.items[i].unit}` : "");

  // The latest entry nobody has counted yet, and what the AI saw ticked
  // on its paper. That only FILLS the boxes; a person presses Save.
  // Stones booked by themselves do not settle the loose goods on the
  // same paper: those still wait here with their ticks.
  const counted = new Set(returns.filter((r) => !r.by_slip).map((r) => r.movement_id));
  const slipped = new Set(returns.filter((r) => r.by_slip).map((r) => r.movement_id));
  const entry = [...moves].reverse().find((m) =>
    m.direction === "in" && !counted.has(m.id) && (!slipped.has(m.id) || !!m.ticks?.length)) ?? null;
  const ticks = entry?.ticks ?? [];

  // Works like the rubber stamp on the gate's own paper: set the date
  // once, then press every line that carries it.
  const today = istDay(Date.now());
  const [stamp, setStamp] = useState(entry ? istDay(entry.moved_at) : today);
  const [went, setWent] = useState(istDay(c.created_at));
  const [n, setN] = useState<Mark[]>(() =>
    c.items.map((_, i) => {
      const k = ticks.find((x) => x.line === i);
      if (!k || !entry) return NONE;
      const s = (v?: number) => (v ? String(v) : "");
      return { back: s(k.back), broken: s(k.broken), missing: s(k.missing), on: istDay(entry.moved_at) };
    }),
  );
  const put = (i: number, m: Mark) => setN((l) => l.map((x, k) => (k === i ? m : x)));
  // Pressing the same thing with the same date again takes it off.
  const press = (i: number, p: Pile) =>
    put(i, n[i][p] && n[i].on === stamp ? NONE : { ...NONE, [p]: "1", on: stamp });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const num = (v: string) => Number(v) || 0;
  const after = (i: number) =>
    Math.round((t[i].out - num(n[i].back) - num(n[i].broken) - num(n[i].missing)) * 1000) / 1000;
  const any = n.some((r) => num(r.back) || num(r.broken) || num(r.missing));
  const tooMany = c.items.findIndex((_, i) => after(i) < 0);
  const left = c.items.map((it, i) => ({ it, k: after(i) })).filter((x) => x.k > 0);
  const open = c.items.map((_, i) => i).filter((i) => t[i].out > 0);

  /** The same marks, gathered by date as the database takes them. */
  const days = (): SheetDay[] => {
    const by = new Map<string, SheetDay["lines"]>();
    n.forEach((r, line) => {
      const l = { line, back: num(r.back), broken: num(r.broken), missing: num(r.missing) };
      if (l.back || l.broken || l.missing) by.set(r.on, [...(by.get(r.on) ?? []), l]);
    });
    return [...by].map(([on, lines]) => ({ on, lines }));
  };
  /** The date a coded piece came back, for the table that mirrors the sheet. */
  const backOn = (i: number, p: Pile) => {
    const hit = returns.find((r) => r.lines.some((l) => l.line === i && l[p]));
    return hit ? short(cameAt(hit)) : null;
  };
  const cell = (i: number, p: Pile) => (t[i][p] ? (c.items[i].code ? backOn(i, p) : t[i][p]) : "–");

  const run = async (job: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await job();
      if (!res.ok) setErr(res.error ?? "That did not work.");
      router.refresh();
    } catch {
      setErr("No connection. Try again.");
    }
    setBusy(false);
  };

  const canCount = c.returnable && !!c.left_at && !c.settled_at && !c.cancelled_at;

  return (
    <div className="gc" data-kbd-off>
      <ChallanStyles />
      <div>
        <Link href="/gate/challans" className="gc-back">← Challans</Link>
        <div className="gc-head">
          <h1>{c.challan_no}</h1>
          <span className="gc-sheet" title="The big number on the gate sheet and on the stones">Sheet {sheetNo(c.challan_no)}</span>
          <span className={`gc-st gc-st--${state}`}>{STATE_LABEL[state]}</span>
          <div className="gc-gap" />
          {!c.left_at && !c.cancelled_at ? (
            <>
              <button type="button" className="gc-btn gc-btn--bad" disabled={busy}
                onClick={() => { if (confirm(`Cancel ${c.challan_no}? Its number is not used again.`)) void run(() => cancelChallanAction(c.id)); }}>
                Cancel challan
              </button>
              <Link className="gc-btn" href={`/gate/challans/${c.id}/edit`}>Change</Link>
            </>
          ) : null}
          {c.left_by_hand && !returns.length && !moves.some((m) => m.direction === "out") && !c.cancelled_at ? (
            <button type="button" className="gc-btn" disabled={busy}
              onClick={() => { if (confirm("Take back the date the goods went out?")) void run(() => setLeftAction(c.id, null)); }}>
              They have not gone yet
            </button>
          ) : null}
          {!c.cancelled_at ? (
            <a className="gc-btn gc-btn--main" href={`/gate/challans/${c.id}/print`} target="_blank" rel="noreferrer">Print</a>
          ) : null}
        </div>
      </div>

      {err ? <div className="gc-err">{err}</div> : null}

      <div className="gc-card">
        <div className="gc-party">{c.party}</div>
        <div className="gc-sub">{[c.party_phone, c.party_address].filter(Boolean).join(" · ")}</div>
        <div className="gc-sub">
          {[c.purpose, c.vehicle_no, `made ${day(c.created_at)}${c.created_by && names[c.created_by] ? ` by ${names[c.created_by]}` : ""}`,
            c.left_at && `went out ${day(c.left_at)}`,
            c.expected_back && `expected back ${day(c.expected_back)}`].filter(Boolean).join(" · ")}
        </div>
        {c.note ? <div className="gc-sub">{c.note}</div> : null}
      </div>

      {!c.left_at && !c.cancelled_at ? (
        <div className="gc-card gc-next">
          <h2>When did the goods go out?</h2>
          <div className="gc-stamp">
            <input type="date" aria-label="Date the goods went out" value={went} max={today} onChange={(e) => setWent(e.target.value)} />
            <button type="button" className="gc-btn gc-btn--main" disabled={busy || !went} onClick={() => run(() => setLeftAction(c.id, went))}>
              {busy ? "Saving…" : "Yes, they went out"}
            </button>
          </div>
          <div className="gc-hint">Until this is saved, these goods are not counted as outside.</div>
        </div>
      ) : null}

      {canCount ? (
        <div className="gc-card">
          <h2>Copy the dates from the gate sheet</h2>
          {entry ? (
            <div className="gc-hint" style={{ marginBottom: 10 }}>
              {ticks.length
                ? `Filled in from the ticks on the challan that came in ${when(entry.moved_at)}. Check it against the goods before saving.`
                : entry.read_status === "pending"
                  ? "The photo from the gate is still being read. You can also enter it here."
                  : `Came in ${when(entry.moved_at)}. No ticks were read from the paper, so enter it here.`}
            </div>
          ) : null}
          <div className="gc-stamp">
            <label className="gc-f"><span className="gc-l">Date on the stamp</span>
              <input type="date" value={stamp} min={istDay(c.left_at!)} max={today} onChange={(e) => setStamp(e.target.value)} /></label>
            {open.length > 1 ? (
              <button type="button" className="gc-btn" disabled={!stamp}
                onClick={() => setN((l) => l.map((x, i) => (t[i].out > 0 && !num(x.back) && !num(x.broken) && !num(x.missing)
                  ? { ...NONE, back: String(t[i].out), on: stamp } : x)))}>
                Everything else came back this day
              </button>
            ) : null}
          </div>
          <div className="gc-hint">Set the date, then press each line that has it. For another date, change it here and go on.</div>
          <div className="gc-sheet-lines">
            {open.map((i) => {
              const it = c.items[i];
              return (
                <div key={i} className="gc-mark">
                  <span className="gc-mark-n">{i + 1}</span>
                  <span style={{ minWidth: 0 }}>{label(i)}{it.remark ? <span className="gc-sub"> · {it.remark}</span> : null}
                    {it.code ? null : <span className="gc-sub" style={{ display: "block" }}>{t[i].out}{unit(i)} outside{n[i].on ? `, on ${short(`${n[i].on}T12:00:00+05:30`)}` : ""}</span>}
                  </span>
                  <span className="gc-marks">
                    {PILES.map((p) => it.code ? (
                      <button key={p.id} type="button" disabled={!stamp} aria-pressed={!!n[i][p.id]}
                        className={`gc-chip gc-chip--${p.id}${n[i][p.id] ? " gc-chip--on" : ""}`} onClick={() => press(i, p.id)}>
                        {n[i][p.id] ? `${p.id === "back" ? "Back" : p.label} ${short(`${n[i].on}T12:00:00+05:30`)}` : p.label}
                      </button>
                    ) : (
                      <label key={p.id} className="gc-f"><span className="gc-l">{p.label}</span>
                        <input type="number" min="0" step="any" inputMode="decimal" disabled={!stamp} aria-label={`${it.name}: ${p.label}`}
                          value={n[i][p.id]} onChange={(e) => put(i, { ...n[i], [p.id]: e.target.value, on: stamp })} /></label>
                    ))}
                  </span>
                </div>
              );
            })}
          </div>
          <input style={{ margin: "12px 0" }} aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className={tooMany >= 0 ? "gc-err" : "gc-warn"} style={{ marginBottom: 12 }}>
            {tooMany >= 0
              ? `${c.items[tooMany].code ?? c.items[tooMany].name}: that is more than is outside.`
              : left.length
                ? `The sheet stays in the red part. Still outside after this: ${left.map((x) => itemText(x.it, x.k)).join(", ")}.`
                : "Every line has a date. The sheet moves to the green part."}
          </div>
          <button type="button" className="gc-btn gc-btn--main" disabled={busy || !any || tooMany >= 0}
            onClick={() => run(() => enterSheetAction(c.id, entry?.id ?? null, days(), note))}>
            {busy ? "Saving…" : "Save the dates"}
          </button>
        </div>
      ) : null}

      <div className="gc-card">
        <h2>Items</h2>
        {!c.left_at && !c.cancelled_at && c.items.some((i) => isOwnCode(i.code)) ? (
          <div className="gc-note">Write each ITEM code on its piece with a marker before it leaves. That is how it is found on the sheet when it comes back.</div>
        ) : null}
        <div className="gc-scroll">
          <table className="gc-t">
            <thead>
              <tr><th>Item</th><th>Sent</th>
                {c.returnable ? <><th>Came back</th><th>Broken</th><th>Missing</th><th>Still outside</th></> : null}</tr>
            </thead>
            <tbody>
              {c.items.map((it, i) => (
                <tr key={i}>
                  <td>{label(i)}{it.remark ? <span className="gc-sub"> · {it.remark}</span> : null}</td>
                  <td>{it.qty}{unit(i)}</td>
                  {c.returnable ? (
                    <>
                      <td>{cell(i, "back")}</td>
                      <td className={t[i].broken ? "gc-late" : undefined}>{cell(i, "broken")}</td>
                      <td className={t[i].missing ? "gc-late" : undefined}>{cell(i, "missing")}</td>
                      <td style={{ fontWeight: 800 }}>{c.left_at ? t[i].out : "–"}</td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="gc-card">
        <h2>History</h2>
        {!moves.length && !returns.length && !c.left_by_hand ? <div className="gc-hint">It has not gone out yet.</div> : null}
        {c.left_by_hand && !moves.some((m) => m.direction === "out") ? (
          <div className="gc-line"><b>Went out</b><span>{day(c.left_by_hand)}</span><span className="gc-sub">from the gate sheet</span></div>
        ) : null}
        {[
          ...moves.map((m) => ({ at: m.moved_at, m, r: null as GateReturn | null })),
          ...returns.map((r) => ({ at: cameAt(r), m: null as GateCard | null, r })),
        ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(({ at, m, r }) => (
          <div key={(m ?? r)!.id} className="gc-line">
            <b>{m ? (m.direction === "out" ? "↗ Exit" : "↙ Entry") : r!.by_slip ? "From the slip" : "Came back"}</b>
            <span>{r?.came_on ? day(at) : when(at)}</span>
            <span className="gc-sub">{m ? m.by_name
              : [r!.confirmed_by && names[r!.confirmed_by], r!.came_on && `entered ${when(r!.created_at)}`].filter(Boolean).join(", ")}</span>
            {r ? (
              <span style={{ width: "100%" }}>
                {r.lines.map((l) => {
                  const bits = [l.back && `${l.back} back`, l.broken && `${l.broken} broken`, l.missing && `${l.missing} missing`].filter(Boolean);
                  const it = c.items[l.line];
                  return it?.code ? `${it.code} ${l.broken ? "broken" : l.missing ? "missing" : "back"}` : `${it?.name}: ${bits.join(", ")}`;
                }).join(" · ")}
                {r.note ? <span className="gc-sub"> · {r.note}</span> : null}
              </span>
            ) : null}
            {m?.problems.length ? <span className="gc-warn" style={{ width: "100%" }}>{m.problems.join(" · ")}</span> : null}
            {m ? (
              <span className="gc-shots">
                {[...m.photos, ...m.goods].map((p) => p.url ? (
                  <a key={p.path} href={p.url} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt="Photo from the gate" />
                  </a>
                ) : null)}
              </span>
            ) : null}
          </div>
        ))}
        {returns.length && !returns[returns.length - 1].by_slip ? (
          <button type="button" className="gc-btn" style={{ marginTop: 10 }} disabled={busy}
            onClick={() => { if (confirm("Undo the last date that was entered?")) void run(() => undoReturnAction(c.id)); }}>
            Undo the last one entered
          </button>
        ) : null}
      </div>
    </div>
  );
}
