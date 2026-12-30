"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { MissedVoucher } from "@/lib/missed-vouchers";
import { resendMissedVouchersAction } from "../actions";

/** Ticked to begin with: paid in the last ten days. Older ones are listed, not ticked. */
const FRESH_DAYS = 10;
const AT_ONCE = 5;

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }) : "—";
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function MissedVouchersClient({ rows: initial, blocked, now }: { rows: MissedVoucher[]; blocked: boolean; now: number }) {
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const fresh = (r: MissedVoucher) => now - Date.parse(r.paidAt ?? "") < FRESH_DAYS * 86_400_000;
  const [ticked, setTicked] = useState(() => new Set(initial.filter(fresh).map((r) => r.paymentId)));
  const [asking, setAsking] = useState(false);
  const [run, setRun] = useState<{ done: number; of: number } | null>(null);
  const [result, setResult] = useState<{ sent: number; failed: Array<{ who: string; why: string }>; stopped: boolean } | null>(null);
  const stop = useRef(false);

  const groups = useMemo(() => {
    const split = { fresh: new Map<string, MissedVoucher[]>(), older: new Map<string, MissedVoucher[]>() };
    for (const r of rows) {
      const m = now - Date.parse(r.paidAt ?? "") < FRESH_DAYS * 86_400_000 ? split.fresh : split.older;
      const l = m.get(r.vendor); if (l) l.push(r); else m.set(r.vendor, [r]);
    }
    return split;
  }, [rows, now]);

  const chosen = rows.filter((r) => ticked.has(r.paymentId));
  const vendors = new Set(chosen.map((r) => r.vendor)).size;
  const total = chosen.reduce((n, r) => n + r.amount, 0);
  const freshRows = rows.filter(fresh);

  function toggle(ids: string[]) {
    setAsking(false);
    setTicked((prev) => {
      const next = new Set(prev);
      const all = ids.every((i) => next.has(i));
      for (const i of ids) { if (all) next.delete(i); else next.add(i); }
      return next;
    });
  }

  async function send() {
    const queue = chosen;
    setAsking(false); setResult(null); stop.current = false;
    setRun({ done: 0, of: queue.length });
    let sent = 0;
    const failed: Array<{ who: string; why: string }> = [];
    for (let i = 0; i < queue.length && !stop.current; i += AT_ONCE) {
      const part = queue.slice(i, i + AT_ONCE);
      let results: Array<{ paymentId: string; sent: boolean; reason?: string }>;
      try {
        const res = await resendMissedVouchersAction(part.map((r) => r.paymentId));
        if (!res.ok) throw new Error(res.error);
        results = res.results;
      } catch (e) {
        failed.push({ who: "Stopped", why: e instanceof Error ? e.message : "The connection dropped." });
        stop.current = true;
        break;
      }
      const gone = new Set(results.filter((r) => r.sent).map((r) => r.paymentId));
      sent += gone.size;
      for (const r of results) {
        if (!r.sent) failed.push({ who: part.find((p) => p.paymentId === r.paymentId)?.vendor ?? "", why: r.reason ?? "" });
      }
      setRows((prev) => prev.filter((r) => !gone.has(r.paymentId)));
      setRun({ done: Math.min(i + part.length, queue.length), of: queue.length });
      // MSG91 refused every one of them: it is WhatsApp, not the vendor.
      // Don't work through the rest just to be refused each time.
      if (results.every((r) => !r.sent && r.reason?.startsWith("MSG91"))) { stop.current = true; break; }
    }
    setResult({ sent, failed, stopped: stop.current });
    setRun(null);
    router.refresh();
  }

  const section = (m: Map<string, MissedVoucher[]>) => [...m].map(([vendor, list]) => {
    const ids = list.map((r) => r.paymentId);
    const on = ids.filter((i) => ticked.has(i)).length;
    return (
      <div className="mv-vendor" key={vendor}>
        <label className="mv-name">
          <input type="checkbox" className="plan-check" checked={on === ids.length} disabled={!!run}
            ref={(el) => { if (el) el.indeterminate = on > 0 && on < ids.length; }}
            onChange={() => toggle(ids)} />
          <strong>{vendor}</strong>
          <span>{rupees(list.reduce((n, r) => n + r.amount, 0))}</span>
        </label>
        {list.map((r) => (
          <label className="mv-pay" key={r.paymentId}>
            {list.length > 1
              ? <input type="checkbox" className="plan-check" checked={ticked.has(r.paymentId)} disabled={!!run} onChange={() => toggle([r.paymentId])} />
              : <i aria-hidden="true" />}
            <span>Bill {r.billNo || "—"}</span>
            <span>{day(r.paidAt)}</span>
            <span>{r.emailed && <em>Already emailed</em>}</span>
            <span className="amt">{list.length > 1 ? rupees(r.amount) : ""}</span>
          </label>
        ))}
      </div>
    );
  });

  return (
    <div className="mv">
      <Styles />
      <h1>Vouchers not sent on WhatsApp</h1>
      <p className="mv-lead">
        {rows.length === 0
          ? "Every payment voucher in the last month has gone out."
          : "These payments were made, but WhatsApp refused the voucher. The vendor did not get it there."}
      </p>

      {blocked && rows.length > 0 && !result && (
        <p className="mv-note bad">WhatsApp is still not working. Fix that first, or these will be refused again.</p>
      )}
      {result && (
        <div className={`mv-note ${result.failed.length ? "bad" : "good"}`} role="status">
          <b>{many(result.sent, "voucher")} sent.</b>
          {result.failed.length > 0 && (
            <>
              {" "}{result.stopped ? "It stopped there." : `${result.failed.length} did not go:`}
              <ul>{result.failed.slice(0, 6).map((f, i) => <li key={i}>{f.who}: {f.why}</li>)}</ul>
            </>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <>
          <div className="mv-tools">
            <button type="button" disabled={!!run} onClick={() => { setAsking(false); setTicked(new Set(freshRows.map((r) => r.paymentId))); }}>
              Last {FRESH_DAYS} days ({freshRows.length})
            </button>
            <button type="button" disabled={!!run} onClick={() => { setAsking(false); setTicked(new Set(freshRows.filter((r) => !r.emailed).map((r) => r.paymentId))); }}>
              Only those who got no email ({freshRows.filter((r) => !r.emailed).length})
            </button>
            <button type="button" disabled={!!run} onClick={() => { setAsking(false); setTicked(new Set()); }}>Untick all</button>
          </div>

          {groups.fresh.size > 0 && <div className="mv-list">{section(groups.fresh)}</div>}
          {groups.older.size > 0 && (
            <>
              <h2>Older than {FRESH_DAYS} days</h2>
              <div className="mv-list">{section(groups.older)}</div>
            </>
          )}

          <div className="mv-bar">
            {run ? (
              <>
                <span>Sending <b>{run.done}</b> of {run.of}. Keep this page open.</span>
                <progress value={run.done} max={run.of} />
                <button type="button" onClick={() => { stop.current = true; }}>Stop</button>
              </>
            ) : asking ? (
              <>
                <span>Send <b>{many(chosen.length, "message")}</b> to <b>{many(vendors, "vendor")}</b> now? This can&apos;t be undone.</span>
                <button type="button" onClick={() => setAsking(false)}>Cancel</button>
                <button type="button" className="go" onClick={send}>Yes, send</button>
              </>
            ) : (
              <>
                <span>{chosen.length === 0 ? "Nothing ticked."
                  : <><b>{many(chosen.length, "voucher")}</b> to {many(vendors, "vendor")}, {rupees(total)}</>}</span>
                <button type="button" className="go" disabled={chosen.length === 0} onClick={() => setAsking(true)}>Send on WhatsApp</button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Styles() {
  return (
    <style>{`
/* The shell's overflow-x:hidden stops sticky working; clip does not. */
.main-shell:has(.mv) { overflow-x: clip; }
.mv { max-width: 860px; }
.mv h1 { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -.01em; }
.mv h2 { margin: 26px 0 10px; font-size: 15px; font-weight: 700; }
.mv-lead { margin: 6px 0 18px; font-size: 14px; color: var(--muted); }
.mv-note { margin: 0 0 16px; padding: 12px 14px; border-radius: 10px; font-size: 14px; border: 1px solid; color: var(--text); }
.mv-note.good { border-color: rgba(22,163,74,.45); background: rgba(22,163,74,.09); }
.mv-note.bad { border-color: rgba(220,38,38,.45); background: rgba(220,38,38,.08); }
.mv-note ul { margin: 8px 0 0; padding-left: 18px; }
.mv button { height: 38px; padding: 0 14px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); color: var(--text);
  font-size: 13.5px; font-weight: 600; cursor: pointer; }
.mv button:hover:not(:disabled) { border-color: var(--gold); }
.mv button:disabled { opacity: .5; cursor: not-allowed; }
.mv button.go { height: 44px; padding: 0 20px; background: var(--gold); border-color: var(--gold); color: #2D2410; font-size: 14.5px; font-weight: 700; }
.mv-tools { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.mv-list { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow: hidden; }
.mv-vendor { padding: 10px 16px; border-bottom: 1px solid var(--border); }
.mv-vendor:last-child { border-bottom: 0; }
.mv-vendor label { display: flex; align-items: center; margin: 0; cursor: pointer; font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--text); }
.mv-name { gap: 12px; min-height: 30px; font-size: 14.5px; }
.mv-name strong { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.mv-name span { font-weight: 600; font-variant-numeric: tabular-nums; }
.mv-pay { gap: 12px; min-height: 28px; font-size: 13px; padding-left: 28px; }
.mv-pay > * { color: var(--muted); }
.mv-pay > i { width: 16px; flex-shrink: 0; }
.mv-pay > span:nth-child(2) { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.mv-pay > span:nth-child(3) { width: 58px; }
.mv-pay > span:nth-child(4) { width: 112px; }
.mv-pay .amt { width: 96px; text-align: right; font-variant-numeric: tabular-nums; }
.mv-pay em { font-style: normal; font-size: 12px; font-weight: 600; color: var(--muted); padding: 1px 7px; border: 1px solid var(--border); border-radius: 5px; white-space: nowrap; }
.mv-bar { position: sticky; bottom: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; margin-top: 16px; padding: 12px 16px;
  border: 1px solid var(--border); border-radius: 12px; background: var(--surface); box-shadow: 0 -4px 18px rgba(0,0,0,.08); font-size: 14px; }
.mv-bar > span { flex: 1; min-width: 200px; }
.mv-bar progress { width: 160px; height: 8px; accent-color: var(--gold); }
@media (max-width: 640px) {
  .mv-pay { padding-left: 0; gap: 8px; }
  .mv-pay > span:nth-child(4) { width: auto; }
  .mv-pay .amt { width: auto; }
}
`}</style>
  );
}
