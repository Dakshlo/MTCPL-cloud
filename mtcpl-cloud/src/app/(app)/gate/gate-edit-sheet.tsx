"use client";

import { useState } from "react";

import { findChallanNo, type GateCard, type GateItem } from "@/lib/gate";
import { editCrossingAction } from "./actions";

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
  /** One of our own numbers: the challan itself fills in the rest. */
  const ours = findChallanNo(no);

  const setItem = (i: number, p: Partial<GateItem>) =>
    setItems((l) => l.map((x, k) => (k === i ? { ...x, ...p } : x)));

  const save = async () => {
    setBusy(true);
    setErr(null);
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
          <button type="button" className="gt-icon" aria-label="Close" onClick={onClose} disabled={busy}>×</button>
        </div>
        <div className="gt-sheet-body">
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
