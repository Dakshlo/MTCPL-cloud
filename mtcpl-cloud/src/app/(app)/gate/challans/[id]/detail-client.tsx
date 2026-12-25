"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { isOwnCode, challanState, itemText, tally, type GateCard, type GateChallan, type GateReturn } from "@/lib/gate";
import { cancelChallanAction, confirmReturnAction, undoReturnAction } from "../actions";
import { ChallanStyles } from "../challan-styles";
import { STATE_LABEL } from "../state-label";

const when = (d: string) =>
  new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const day = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

type Pile = "back" | "broken" | "missing";
const PILES: { id: Pile; label: string }[] = [
  { id: "back", label: "Came back" },
  { id: "broken", label: "Broken" },
  { id: "missing", label: "Missing" },
];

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

  const [n, setN] = useState<Record<Pile, string>[]>(() =>
    c.items.map((_, i) => {
      const k = ticks.find((x) => x.line === i);
      const s = (v?: number) => (v ? String(v) : "");
      return { back: s(k?.back), broken: s(k?.broken), missing: s(k?.missing) };
    }),
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const num = (v: string) => Number(v) || 0;
  const after = (i: number) =>
    Math.round((t[i].out - num(n[i].back) - num(n[i].broken) - num(n[i].missing)) * 1000) / 1000;
  const any = n.some((r) => num(r.back) || num(r.broken) || num(r.missing));
  const tooMany = c.items.findIndex((_, i) => after(i) < 0);
  const left = c.items.map((it, i) => ({ it, k: after(i) })).filter((x) => x.k > 0);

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
            c.expected_back && `expected back ${day(c.expected_back)}`].filter(Boolean).join(" · ")}
        </div>
        {c.note ? <div className="gc-sub">{c.note}</div> : null}
      </div>

      <div className="gc-card">
        <h2>Items</h2>
        {!c.left_at && !c.cancelled_at && c.items.some((i) => isOwnCode(i.code)) ? (
          <div className="gc-note">Write each ITEM code on its piece with a marker before it leaves. The gate copies the code from the piece when it comes back.</div>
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
                      <td>{t[i].back || "–"}</td>
                      <td className={t[i].broken ? "gc-late" : undefined}>{t[i].broken || "–"}</td>
                      <td className={t[i].missing ? "gc-late" : undefined}>{t[i].missing || "–"}</td>
                      <td style={{ fontWeight: 800 }}>{c.left_at ? t[i].out : "–"}</td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {canCount ? (
        <div className="gc-card">
          <h2>Count what came back</h2>
          <div className="gc-hint" style={{ marginBottom: 10 }}>
            {entry
              ? ticks.length
                ? `Filled in from the ticks on the challan that came in ${when(entry.moved_at)}. Check it against the goods before saving.`
                : entry.read_status === "pending"
                  ? "The photo from the gate is still being read. You can also type the count."
                  : `Came in ${when(entry.moved_at)}. No ticks were read from the paper, so type the count.`
              : "Codes on an entry slip are counted by themselves. Use this only to correct or to add something by hand."}
          </div>
          <div className="gc-scroll">
            <table className="gc-t">
              <thead><tr><th>Item</th><th>Outside</th>{PILES.map((p) => <th key={p.id}>{p.label}</th>)}<th>Left after</th></tr></thead>
              <tbody>
                {c.items.map((it, i) => t[i].out > 0 ? (
                  <tr key={i}>
                    <td>{label(i)}
                      <button type="button" className="gc-back" style={{ background: "none", border: "none", cursor: "pointer", display: "block", padding: "3px 0", fontFamily: "inherit" }}
                        onClick={() => setN((l) => l.map((x, k) => (k === i ? { back: String(t[i].out), broken: "", missing: "" } : x)))}>
                        All back
                      </button>
                    </td>
                    <td>{t[i].out}{unit(i)}</td>
                    {PILES.map((p) => (
                      <td key={p.id}>
                        <input type="number" min="0" step="any" inputMode="decimal" aria-label={`${it.code ?? it.name}: ${p.label}`}
                          value={n[i][p.id]} onChange={(e) => setN((l) => l.map((x, k) => (k === i ? { ...x, [p.id]: e.target.value } : x)))} />
                      </td>
                    ))}
                    <td style={{ fontWeight: 800 }} className={after(i) < 0 ? "gc-late" : undefined}>{after(i)}</td>
                  </tr>
                ) : null)}
              </tbody>
            </table>
          </div>
          <input style={{ margin: "12px 0" }} aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className={tooMany >= 0 ? "gc-err" : "gc-warn"} style={{ marginBottom: 12 }}>
            {tooMany >= 0
              ? `${c.items[tooMany].code ?? c.items[tooMany].name}: that is more than went out.`
              : left.length
                ? `Stays open. Still outside after this: ${left.map((x) => itemText(x.it, x.k)).join(", ")}.`
                : "Everything is accounted for. This finishes the challan."}
          </div>
          <button type="button" className="gc-btn gc-btn--main" disabled={busy || !any || tooMany >= 0}
            onClick={() => run(() => confirmReturnAction(c.id, entry?.id ?? null,
              n.map((r, line) => ({ line, back: num(r.back), broken: num(r.broken), missing: num(r.missing) })), note))}>
            {busy ? "Saving…" : "Save count"}
          </button>
        </div>
      ) : null}

      <div className="gc-card">
        <h2>History</h2>
        {!moves.length && !returns.length ? <div className="gc-hint">It has not reached the gate yet.</div> : null}
        {[
          ...moves.map((m) => ({ at: m.moved_at, m, r: null as GateReturn | null })),
          ...returns.map((r) => ({ at: r.created_at, m: null as GateCard | null, r })),
        ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(({ at, m, r }) => (
          <div key={(m ?? r)!.id} className="gc-line">
            <b>{m ? (m.direction === "out" ? "↗ Exit" : "↙ Entry") : r!.by_slip ? "From the slip" : "Counted"}</b>
            <span>{when(at)}</span>
            <span className="gc-sub">{m ? m.by_name : r!.confirmed_by ? names[r!.confirmed_by] : ""}</span>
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
            onClick={() => { if (confirm("Undo the last count?")) void run(() => undoReturnAction(c.id)); }}>
            Undo last count
          </button>
        ) : null}
      </div>
    </div>
  );
}
