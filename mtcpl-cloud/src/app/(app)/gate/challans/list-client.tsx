"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { ChallanState } from "@/lib/gate";
import { saveAlertNumbersAction, setLeftAction } from "./actions";
import { ChallanStyles } from "./challan-styles";
import { STATE_LABEL } from "./state-label";

export type ListRow = {
  id: string; no: string; party: string; state: ChallanState; made: string; madeDay: string; left_at: string | null;
  expected: string | null; late: boolean; items: string; outside: string; lost: number;
  stones: { code: string; name: string; now: string; at: string | null }[];
};

const TABS: { id: string; label: string; has: (r: ListRow) => boolean }[] = [
  { id: "open", label: "Open", has: (r) => r.state !== "done" && r.state !== "cancelled" },
  { id: "check", label: "To count", has: (r) => r.state === "check" },
  { id: "out", label: "Outside", has: (r) => r.state === "out" },
  { id: "ready", label: "Not left yet", has: (r) => r.state === "ready" },
  { id: "done", label: "Finished", has: (r) => r.state === "done" || r.state === "cancelled" },
];

const day = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });

export function ChallanList({ rows, numbers, waReady }: { rows: ListRow[]; numbers: string[]; waReady: boolean }) {
  const [tab, setTab] = useState("open");
  const [q, setQ] = useState("");
  const [nums, setNums] = useState(numbers.join(", "));
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const wentOut = async (r: ListRow) => {
    setBusy(r.id);
    setErr(null);
    try {
      const res = await setLeftAction(r.id, r.madeDay);
      if (!res.ok) setErr(res.error);
      router.refresh();
    } catch {
      setErr("No connection. Try again.");
    }
    setBusy(null);
  };

  const has = TABS.find((t) => t.id === tab)?.has ?? (() => false);
  const needle = q.trim().toLowerCase();
  // A search looks everywhere: nobody typing a number knows its tab.
  const shown = needle
    ? rows.filter((r) => `${r.no} ${r.party} ${r.items}`.toLowerCase().includes(needle))
    : rows.filter(has);

  // Every coded stone that is outside right now, longest away first.
  const away = rows
    .flatMap((r) => r.stones.filter((s) => s.now === "outside").map((s) => ({ ...s, r })))
    .sort((a, b) => ((a.at ?? "") < (b.at ?? "") ? -1 : 1));
  const days = (d: string | null) => {
    const n = d ? Math.floor((Date.now() - Date.parse(d)) / 86_400_000) : 0;
    return n < 1 ? "today" : n === 1 ? "1 day" : `${n} days`;
  };
  // A search that names a stone answers about that stone.
  const hits = (r: ListRow) => (needle ? r.stones.filter((s) => s.code.toLowerCase().includes(needle)).slice(0, 4) : []);

  return (
    <div className="gc" data-kbd-off>
      <ChallanStyles />
      <div className="gc-head">
        <div>
          <Link href="/gate" className="gc-back">← Gate register</Link>
          <h1>Challans</h1>
        </div>
        <div className="gc-gap" />
        <a href="/api/gate/outside" className="gc-btn" title="Every piece still with a vendor, as Excel">Excel: still outside</a>
        <a href="/gate/slip" target="_blank" rel="noreferrer" className="gc-btn">Print entry slips</a>
        <Link href="/gate/challans/new" className="gc-btn gc-btn--main">＋ New challan</Link>
      </div>

      <div className="gc-tabs">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={`gc-tab${tab === t.id && !needle ? " gc-tab--on" : ""}`}
            onClick={() => { setTab(t.id); setQ(""); }}>
            {t.label} {rows.filter(t.has).length}
          </button>
        ))}
        <button type="button" className={`gc-tab${tab === "stones" && !needle ? " gc-tab--on" : ""}`}
          onClick={() => { setTab("stones"); setQ(""); }}>
          Stones outside {away.length}
        </button>
      </div>
      <input aria-label="Search" placeholder="Search slab code, challan, vendor or item" value={q} onChange={(e) => setQ(e.target.value)} />

      {err ? <div className="gc-err">{err}</div> : null}
      <div className="gc-card" style={{ padding: 0, overflow: "hidden" }}>
        {tab === "stones" && !needle ? (
          away.length ? away.map((s) => (
            <Link key={s.r.id + s.code} href={`/gate/challans/${s.r.id}`} className="gc-row">
              <span className="gc-no">{s.code}</span>
              <span style={{ minWidth: 0 }}>
                <span className="gc-party">{s.name}</span>
                <span className="gc-sub" style={{ display: "block" }}>{s.r.party} · {s.r.no}</span>
              </span>
              <span className={s.r.late ? "gc-late" : "gc-sub"} suppressHydrationWarning>{days(s.at)}</span>
            </Link>
          )) : <div className="gc-hint" style={{ padding: 26, textAlign: "center" }}>No stone is outside.</div>
        ) : shown.length === 0 ? (
          <div className="gc-hint" style={{ padding: 26, textAlign: "center" }}>No challans here.</div>
        ) : shown.map((r) => (
          <div key={r.id} className="gc-rowwrap">
          <Link href={`/gate/challans/${r.id}`} className="gc-row">
            <span className="gc-no">{r.no}</span>
            <span style={{ minWidth: 0 }}>
              <span className="gc-party">{r.party}</span>
              {hits(r).map((s) => (
                <span key={s.code} className="gc-sub" style={{ display: "block" }}>
                  <span className="gc-code">{s.code}</span> {s.name}: <b>{s.now}</b>{s.at ? `, ${day(s.at)}` : ""}
                </span>
              ))}
              <span className="gc-sub gc-clamp" style={hits(r).length ? { display: "none" } : undefined}>
                {r.state === "out" || r.state === "check" ? `Still outside: ${r.outside}` : r.items}
              </span>
              <span className="gc-sub" style={{ display: "block" }}>
                {r.left_at ? `Left ${day(r.left_at)}` : `Made ${day(r.made)}`}
                {r.expected && r.state !== "done" ? (
                  <span className={r.late ? "gc-late" : undefined}> · {r.late ? "was due" : "due"} {day(r.expected)}</span>
                ) : null}
                {r.lost > 0 ? <span className="gc-late"> · {r.lost} broken or missing</span> : null}
              </span>
            </span>
            <span className={`gc-st gc-st--${r.state}`}>{STATE_LABEL[r.state]}</span>
          </Link>
          {r.state === "ready" ? (
            <button type="button" className="gc-btn" disabled={busy !== null} onClick={() => void wentOut(r)}
              title="For another date, open the challan">
              {busy === r.id ? "Saving…" : `Went out ${day(r.made)}`}
            </button>
          ) : null}
          </div>
        ))}
      </div>

      <details className="gc-card">
        <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 14 }}>WhatsApp alert when a challan has info missing</summary>
        <div style={{ display: "flex", gap: 9, marginTop: 12, flexWrap: "wrap" }}>
          <input style={{ flex: "1 1 240px" }} aria-label="Mobile numbers" inputMode="tel" placeholder="Mobile numbers, separated by commas"
            value={nums} onChange={(e) => setNums(e.target.value)} />
          <button type="button" className="gc-btn" onClick={async () => {
            const res = await saveAlertNumbersAction(nums);
            setMsg(res.ok ? (res.numbers.length ? "Saved." : "Saved. Alerts are off.") : res.error);
          }}>Save</button>
        </div>
        <div className="gc-hint" style={{ marginTop: 8 }}>
          {msg ? `${msg} ` : ""}
          {waReady ? "Leave it empty to turn alerts off." : "Nothing is sent until the WhatsApp template is approved and switched on."}
        </div>
      </details>
    </div>
  );
}
