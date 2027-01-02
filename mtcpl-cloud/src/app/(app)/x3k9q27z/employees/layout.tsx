/**
 * Cash Employees (mig 260), reached from the personal ledger and from nowhere
 * else. The menu and the top bar are taken away as they are on the ledger, so
 * the way out is the arrow back to it. In no menu and in no page search.
 */

export default function CashEmployeesLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="cash-room">
      <style>{`
.app-shell:has(.cash-room) { grid-template-columns: minmax(0, 1fr); --content-left: 0px; }
.app-shell:has(.cash-room) :is(.sidebar, .sidebar-backdrop, .hamburger-btn, .topbar) { display: none !important; }
/* With no top bar over them, these stick to the top of the window. */
.cash-room .sl-rail { top: 14px; max-height: calc(100vh - 28px); }
.ce-table table { min-width: 800px; }
.ce-table th:nth-child(1) { width: 22%; }
.ce-table th:nth-child(2) { width: 15%; }
.ce-table th:nth-child(3) { width: 13%; }
.ce-table th:nth-child(4) { width: 10%; }
.ce-table th:nth-child(5) { width: 12%; }
.ce-table th:nth-child(6) { width: 15%; }
.ce-table th:nth-child(7) { width: 13%; }
.ce-table th, .ce-table td { padding-left: 9px; padding-right: 9px; }
.ce-table th:first-child, .ce-table td:first-child { padding-left: 14px; }
.ce-table .n { font-weight: 700; font-variant-numeric: tabular-nums; }
.ce-table .n small { font-weight: 500; }
.ce-table .n small.sl-wait { font-weight: 600; }
.ce-table .sl-dots { margin-left: 3px; width: 30px; }
.ce-pay { padding: 8px 15px; border: 1px solid var(--gold-border); border-radius: 8px; background: var(--gold-subtle); cursor: pointer; font: inherit; font-size: 12.5px; font-weight: 800; color: var(--gold-dark); }
.ce-pay:hover { border-color: var(--gold-dark); }
.ce-do { display: block; white-space: normal; border: none; background: none; padding: 0; margin-top: 2px; cursor: pointer; text-align: left; font: inherit; font-size: 11.5px; font-weight: 700; color: var(--gold-dark); text-decoration: underline; text-underline-offset: 2px; }
@container (min-width: 1000px) {
  .sl-split .ce-table { overflow: clip; }
  .sl-split .ce-table th { position: sticky; top: 0; z-index: 2; }
}
@container (max-width: 860px) { .cash-room .sl-rail { max-height: none; } }
`}</style>
      {children}
    </div>
  );
}
