"use client";

import Link from "next/link";
import { useState } from "react";

import type { ChallanState } from "@/lib/gate";
import { saveAlertNumbersAction } from "./actions";
import { ChallanStyles } from "./challan-styles";
import { STATE_LABEL } from "./state-label";

export type ListRow = {
  id: string; no: string; party: string; state: ChallanState; made: string; left_at: string | null;
  expected: string | null; late: boolean; items: string; outside: string; lost: number;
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

  const has = TABS.find((t) => t.id === tab)!.has;
  const needle = q.trim().toLowerCase();
  // A search looks everywhere: nobody typing a number knows its tab.
  const shown = needle
    ? rows.filter((r) => `${r.no} ${r.party} ${r.items}`.toLowerCase().includes(needle))
    : rows.filter(has);

  return (
    <div className="gc" data-kbd-off>
      <ChallanStyles />
      <div className="gc-head">
        <div>
          <Link href="/gate" className="gc-back">← Gate register</Link>
          <h1>Challans</h1>
        </div>
        <div className="gc-gap" />
        <Link href="/gate/challans/new" className="gc-btn gc-btn--main">＋ New challan</Link>
      </div>

      <div className="gc-tabs">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={`gc-tab${tab === t.id && !needle ? " gc-tab--on" : ""}`}
            onClick={() => { setTab(t.id); setQ(""); }}>
            {t.label} {rows.filter(t.has).length}
          </button>
        ))}
      </div>
      <input aria-label="Search" placeholder="Search number, vendor or item" value={q} onChange={(e) => setQ(e.target.value)} />

      <div className="gc-card" style={{ padding: 0, overflow: "hidden" }}>
        {shown.length === 0 ? (
          <div className="gc-hint" style={{ padding: 26, textAlign: "center" }}>No challans here.</div>
        ) : shown.map((r) => (
          <Link key={r.id} href={`/gate/challans/${r.id}`} className="gc-row">
            <span className="gc-no">{r.no}</span>
            <span style={{ minWidth: 0 }}>
              <span className="gc-party">{r.party}</span>
              <span className="gc-sub gc-clamp">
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
