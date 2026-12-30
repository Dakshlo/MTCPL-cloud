"use client";

/**
 * Shown the moment somebody is opened from a list: their name is already
 * known there, so it is up before the rest has arrived.
 */

import { openingName } from "../../_ui/salary-parts";

export default function PersonLoading() {
  const name = openingName();
  return (
    <section className="page-card" aria-busy="true" aria-live="polite">
      <style>{`
        @keyframes sl-pulse { 50% { opacity: .45; } }
        .sl-sk { background: var(--border-light); border-radius: 7px; animation: sl-pulse 1.3s ease-in-out infinite; }
        .sl-sk-grid { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 18px; margin-top: 22px; }
        @media (max-width: 1100px) { .sl-sk-grid { grid-template-columns: minmax(0, 1fr); } }
        @media (prefers-reduced-motion: reduce) { .sl-sk { animation: none; } }
      `}</style>
      <div className="sl-sk" style={{ width: 90, height: 13, margin: "6px 0 16px" }} />
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <div className="sl-sk" style={{ width: 84, height: 105, borderRadius: 12 }} />
        <div style={{ flex: 1 }}>
          {name ? <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: "-.02em", lineHeight: 1.2 }}>{name}</h1> : <div className="sl-sk" style={{ width: 240, height: 26 }} />}
          <div className="sl-sk" style={{ width: 300, maxWidth: "70%", height: 13, marginTop: 10 }} />
        </div>
      </div>
      <div className="sl-sk-grid">
        <div className="sl-sk" style={{ height: 300, borderRadius: 12 }} />
        <div className="sl-sk" style={{ height: 300, borderRadius: 12 }} />
      </div>
    </section>
  );
}
