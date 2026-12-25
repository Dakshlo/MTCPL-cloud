"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { isPieces, type GateChallan, type GateItem } from "@/lib/gate";
import type { PartyBook } from "../_data";
import { saveChallanAction } from "./actions";
import { StonePicker } from "./stone-picker";

const PURPOSES = ["Jobwork", "Repair", "Sample", "Hire", "Sale", "Other"];
const blank = (): GateItem => ({ name: "", qty: null, unit: "nos", remark: null });

export function ChallanForm({
  challan, parties, itemNames,
}: { challan?: GateChallan; parties: PartyBook; itemNames: string[] }) {
  const router = useRouter();
  const [f, setF] = useState({
    party: challan?.party ?? "",
    party_phone: challan?.party_phone ?? "",
    party_address: challan?.party_address ?? "",
    vehicle_no: challan?.vehicle_no ?? "",
    purpose: challan?.purpose ?? "Jobwork",
    returnable: challan?.returnable ?? true,
    expected_back: challan?.expected_back ?? "",
    note: challan?.note ?? "",
  });
  const [items, setItems] = useState<GateItem[]>(challan?.items ?? []);
  const [mine] = useState(() => (challan?.items ?? []).flatMap((i) => i.code ?? []));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const setItem = (i: number, p: Partial<GateItem>) => setItems((l) => l.map((x, k) => (k === i ? { ...x, ...p } : x)));

  const count = items.reduce((n, i) => n + (isPieces(i) ? i.qty! : 1), 0);

  const pickParty = (name: string) => {
    const hit = parties.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
    set({
      party: name,
      // Fill the blanks from last time, never over something typed.
      ...(hit && !f.party_phone ? { party_phone: hit.phone ?? "" } : {}),
      ...(hit && !f.party_address ? { party_address: hit.address ?? "" } : {}),
    });
  };

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await saveChallanAction({ ...f, id: challan?.id, items: items.filter((i) => i.name.trim()) });
      if (res.ok) {
        router.push(`/gate/challans/${res.id}`);
        return;
      }
      setErr(res.error);
    } catch {
      setErr("No connection. Try again.");
    }
    setBusy(false);
  };

  return (
    <form autoComplete="off" className="gc" style={{ gap: 16 }} data-kbd-off onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <datalist id="gc-parties">{parties.map((p) => <option key={p.name} value={p.name} />)}</datalist>
      <datalist id="gc-items">{itemNames.map((n) => <option key={n} value={n} />)}</datalist>

      <div className="gc-card">
        <h2>Going to</h2>
        <div className="gc-grid">
          <label className="gc-f"><span className="gc-l">Vendor</span>
            <input list="gc-parties" value={f.party} onChange={(e) => pickParty(e.target.value)} autoFocus={!challan} /></label>
          <label className="gc-f"><span className="gc-l">Phone (optional)</span>
            <input inputMode="tel" value={f.party_phone} onChange={(e) => set({ party_phone: e.target.value })} /></label>
          <label className="gc-f"><span className="gc-l">Address (optional)</span>
            <input value={f.party_address} onChange={(e) => set({ party_address: e.target.value })} /></label>
          <label className="gc-f"><span className="gc-l">Vehicle no. (optional)</span>
            <input value={f.vehicle_no} onChange={(e) => set({ vehicle_no: e.target.value })} /></label>
        </div>
      </div>

      <div className="gc-card">
        <h2>What is going out{count ? ` (${count})` : ""}</h2>
        <StonePicker
          chosen={items.filter((i) => i.code).map((i) => i.code!)}
          mine={mine}
          onAdd={(list) => setItems((l) => [
            ...l, ...list.map((s) => ({ code: s.code, name: s.name, qty: 1, unit: "nos", remark: s.size })),
          ])}
        />
        {items.map((it, i) => it.code ? (
          <div key={it.code} className="gc-stone">
            <span className="gc-item-n">{i + 1}</span>
            <span className="gc-code">{it.code}</span>
            <span className="gc-stone-n">{it.name}{it.remark ? <span className="gc-sub"> · {it.remark}</span> : null}</span>
            <button type="button" className="gc-x" aria-label={`Remove ${it.code}`}
              onClick={() => setItems((l) => l.filter((_, k) => k !== i))}>×</button>
          </div>
        ) : (
          <div key={i} className="gc-item">
            <span className="gc-item-n">{i + 1}</span>
            <input list="gc-items" aria-label={`Item ${i + 1}`} placeholder="Item" value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} />
            <input aria-label={`Quantity ${i + 1}`} placeholder="Qty" type="number" min="0" step="any" value={it.qty ?? ""}
              onChange={(e) => setItem(i, { qty: e.target.value === "" ? null : Number(e.target.value) })} />
            <input aria-label={`Unit ${i + 1}`} placeholder="Unit" value={it.unit ?? ""} onChange={(e) => setItem(i, { unit: e.target.value })} />
            <input className="gc-size" aria-label={`Size or remark ${i + 1}`} placeholder="Size / remark" value={it.remark ?? ""} onChange={(e) => setItem(i, { remark: e.target.value })} />
            <button type="button" className="gc-x" aria-label={`Remove item ${i + 1}`}
              onClick={() => setItems((l) => l.filter((_, k) => k !== i))}>×</button>
            {it.name.trim() && it.qty ? (
              <span className="gc-hint gc-code-hint">
                {!isPieces(it) ? "Counted by amount, so no code is made."
                  : it.qty === 1 ? "Gets its own code when you save."
                  : `${it.qty} pieces, so ${it.qty} codes are made when you save.`}
              </span>
            ) : null}
          </div>
        ))}
        <button type="button" className="gc-btn" onClick={() => setItems((l) => [...l, blank()])}>＋ Add something without a code</button>
      </div>

      <div className="gc-card">
        <h2>Why and when</h2>
        <div className="gc-grid">
          <label className="gc-f"><span className="gc-l">Reason</span>
            <select value={f.purpose} onChange={(e) => set({ purpose: e.target.value, returnable: e.target.value !== "Sale" })}>
              {(PURPOSES.includes(f.purpose) ? PURPOSES : [f.purpose, ...PURPOSES]).map((p) => <option key={p}>{p}</option>)}
            </select></label>
          <label className="gc-f"><span className="gc-l">Will it come back?</span>
            <select value={f.returnable ? "yes" : "no"} onChange={(e) => set({ returnable: e.target.value === "yes" })}>
              <option value="yes">Yes, track it</option>
              <option value="no">No</option>
            </select></label>
          {f.returnable ? (
            <label className="gc-f"><span className="gc-l">Expected back (optional)</span>
              <input type="date" value={f.expected_back} onChange={(e) => set({ expected_back: e.target.value })} /></label>
          ) : null}
          <label className="gc-f"><span className="gc-l">Note (optional)</span>
            <input value={f.note} onChange={(e) => set({ note: e.target.value })} /></label>
        </div>
      </div>

      {err ? <div className="gc-err">{err}</div> : null}
      <div><button type="submit" className="gc-btn gc-btn--main" disabled={busy}>{busy ? "Saving…" : challan ? "Save changes" : "Make challan"}</button></div>
    </form>
  );
}
