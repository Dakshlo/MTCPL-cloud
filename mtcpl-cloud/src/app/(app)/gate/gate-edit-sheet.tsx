"use client";

import { useEffect, useState } from "react";

import { findChallanNo, type GateCard, type GateItem } from "@/lib/gate";
import type { OutsideCode } from "@/lib/gate-codes";
import { Icon } from "./gate-icons";
import { editCrossingAction, outsideForAction, saveSlipAction } from "./actions";

const blank = (): GateItem => ({ name: "", qty: null, unit: null, remark: null });

/** The office filling in what the photo did not say. */
export function GateEditSheet({ card, onClose, onSaved }: { card: GateCard; onClose: () => void; onSaved: () => void }) {
  const [party, setParty] = useState(card.party ?? "");
  const [no, setNo] = useState(card.challan_no ?? "");
  const [vehicle, setVehicle] = useState(card.vehicle_no ?? "");
  const [note, setNote] = useState(card.note ?? "");
  const [items, setItems] = useState<GateItem[]>(card.items.length ? card.items : [blank()]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // An entry is corrected by STONE first; the plain fields below are for
  // goods that never had a code.
  const entry = card.direction === "in";
  const [outside, setOutside] = useState<OutsideCode[] | null>(null);
  const [stones, setStones] = useState<{ code: string; broken: boolean }[]>(
    (card.slip ?? []).filter((l) => l.code).map((l) => ({ code: l.code!, broken: l.broken })),
  );
  const [find, setFind] = useState("");
  const [solved, setSolved] = useState<string[]>([]);
  const doubts = (card.slip ?? []).filter((l) => l.state !== "back");
  useEffect(() => {
    if (!entry) return;
    void outsideForAction(card.id).then((r) => (r.ok ? setOutside(r.outside) : setErr(r.error)), () => setErr("No connection. Try again."));
  }, [entry, card.id]);
  const has = (c: string) => stones.some((s) => s.code === c);
  const add = (c: string) => { if (!has(c)) setStones((l) => [...l, { code: c, broken: false }]); };
  const words = find.toUpperCase().split(/\s+/).filter(Boolean);
  const list = (outside ?? []).filter((o) => o.left_at && !has(o.code)
    && words.every((w) => `${o.code} ${o.name} ${o.party} ${o.challan_no}`.toUpperCase().includes(w)));
  const byStone = stones.length > 0;

  /** One of our own numbers: the challan itself fills in the rest. */
  const ours = findChallanNo(no);

  const setItem = (i: number, p: Partial<GateItem>) =>
    setItems((l) => l.map((x, k) => (k === i ? { ...x, ...p } : x)));

  const save = async () => {
    setBusy(true);
    setErr(null);
    if (byStone) {
      try {
        const res = await saveSlipAction(card.id, stones, note);
        if (res.ok) return onSaved();
        setErr(res.error);
      } catch {
        setErr("No connection. Try again.");
      }
      setBusy(false);
      return;
    }
    const fd = new FormData();
    fd.set("id", card.id);
    fd.set("party", party);
    fd.set("challan_no", no);
    fd.set("vehicle_no", vehicle);
    fd.set("purpose", card.purpose ?? "");
    fd.set("note", note);
    fd.set("items", JSON.stringify(items));
    try {
      const res = await editCrossingAction(fd);
      if (res.ok) return onSaved();
      setErr(res.error);
    } catch {
      setErr("No connection. Try again.");
    }
    setBusy(false);
  };

  return (
    <div className="gt-scrim">
      <div className="gt-sheet" data-kbd-off role="dialog" aria-label="Correct entry">
        <div className="gt-sheet-top">
          <div className="gt-sheet-title">Correct this {card.direction === "out" ? "exit" : "entry"}</div>
          <div className="gt-gap" />
          <button type="button" className="gt-icon" aria-label="Close" onClick={onClose} disabled={busy}><Icon name="close" /></button>
        </div>
        <div className="gt-sheet-body">
          {entry && (byStone || outside === null || outside.length > 0) ? (
            <div className="gt-f">
              <span className="gt-l">Pieces that came back</span>
              {card.photos.length ? (
                <div className="gt-shots">
                  {card.photos.map((p) => p.url ? (
                    <a key={p.path} href={p.url} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img className="gt-slip-img" src={p.url} alt="The slip" />
                    </a>
                  ) : null)}
                </div>
              ) : null}
              {doubts.map((l) => solved.includes(l.read) ? null : (
                <div key={l.read} className="gt-prob">
                  <div>Written: <b>{l.read}</b>{l.options.length ? ". Which one is it?" : " (nothing like it is outside)"}</div>
                  {l.options.length ? (
                    <div className="gt-opts">
                      {l.options.filter((o) => !has(o)).map((o) => <button key={o} type="button" className="gt-pill" onClick={() => { add(o); setSolved((x) => [...x, l.read]); }}>{o}</button>)}
                    </div>
                  ) : null}
                </div>
              ))}
              {stones.map((s) => (
                <div key={s.code} className="gt-stone">
                  <b>{s.code}</b>
                  <label><input type="checkbox" checked={s.broken}
                    onChange={(e) => { const v = e.target.checked; setStones((l) => l.map((x) => (x.code === s.code ? { ...x, broken: v } : x))); }} /> Broken</label>
                  <button type="button" className="gt-line-x" aria-label={`Remove ${s.code}`}
                    onClick={() => setStones((l) => l.filter((x) => x.code !== s.code))}>×</button>
                </div>
              ))}
              <input aria-label="Find a stone" placeholder={outside ? "Find a code, vendor or challan" : "Loading…"} value={find}
                autoCorrect="off" spellCheck={false} onChange={(e) => setFind(e.target.value)} />
              {find.trim() ? (
                <div className="gt-find">
                  {list.slice(0, 40).map((o) => (
                    <button key={o.code} type="button" onClick={() => add(o.code)}>
                      <b>{o.code}</b> {o.name}<span className="gt-item-r"> · {o.party} · {o.challan_no}</span>
                    </button>
                  ))}
                  {outside && !list.length ? <div className="gt-hint" style={{ padding: 10 }}>Nothing outside matches.</div> : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {byStone ? null : <>
          <label className="gt-f">
            <span className="gt-l">Challan no.</span>
            <input value={no} onChange={(e) => setNo(e.target.value)} />
          </label>
          {ours ? (
            <div className="gt-hint">{ours} is our own challan. Its party and items are used.</div>
          ) : (
            <>
              <label className="gt-f">
                <span className="gt-l">Party</span>
                <input value={party} onChange={(e) => setParty(e.target.value)} />
              </label>
              <label className="gt-f">
                <span className="gt-l">Vehicle no.</span>
                <input value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
              </label>
              <div className="gt-f">
                <span className="gt-l">Items</span>
                <div className="gt-lines">
                  {items.map((it, i) => (
                    <div key={i} className="gt-line">
                      <input aria-label="Item" placeholder="Item" value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} />
                      <input aria-label="Quantity" placeholder="Qty" type="number" min="0" step="any" value={it.qty ?? ""}
                        onChange={(e) => setItem(i, { qty: e.target.value === "" ? null : Number(e.target.value) })} />
                      <input aria-label="Unit" placeholder="Unit" value={it.unit ?? ""} onChange={(e) => setItem(i, { unit: e.target.value || null })} />
                      <button type="button" className="gt-line-x" aria-label="Remove item"
                        onClick={() => setItems((l) => (l.length > 1 ? l.filter((_, k) => k !== i) : [blank()]))}>×</button>
                    </div>
                  ))}
                  <button type="button" className="gt-add" onClick={() => setItems((l) => [...l, blank()])}>＋ Item</button>
                </div>
              </div>
            </>
          )}
          </>}
          <label className="gt-f">
            <span className="gt-l">Note</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {err ? <div className="gt-err">{err}</div> : null}
        </div>
        <div className="gt-sheet-foot">
          <button type="button" className="gt-send" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
