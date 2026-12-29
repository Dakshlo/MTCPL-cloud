/**
 * Shown the instant somebody moves between Employees, Pay salary, Records
 * and Approval.
 *
 * The app-wide loading screen does not cover that: it wraps the salary
 * folder as a whole, so a move INSIDE the folder left the old page sitting
 * there until the server had finished, which reads as a click that did
 * nothing. Most of "this module is slow" was that silence.
 */
export default function SalaryLoading() {
  return (
    <section className="page-card" aria-busy="true" aria-live="polite">
      <style>{`
        @keyframes sl-pulse { 50% { opacity: .45; } }
        .sl-sk { background: var(--border-light); border-radius: 7px; animation: sl-pulse 1.3s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .sl-sk { animation: none; } }
      `}</style>
      <div className="sl-sk" style={{ width: 190, height: 24 }} />
      <div className="sl-sk" style={{ width: 320, maxWidth: "70%", height: 13, margin: "10px 0 26px" }} />
      <div style={{ border: "1px solid var(--border)", borderRadius: 12 }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 16, height: 58, padding: "0 18px", borderBottom: i < 3 ? "1px solid var(--border-light)" : "none" }}>
            <div className="sl-sk" style={{ width: 34, height: 34 }} />
            <div className="sl-sk" style={{ width: `${34 - i * 4}%`, height: 14 }} />
          </div>
        ))}
      </div>
    </section>
  );
}
