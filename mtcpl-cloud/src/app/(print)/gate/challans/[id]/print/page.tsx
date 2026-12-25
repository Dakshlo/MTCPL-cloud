/**
 * The printed challan (mig 252). Two A4 pages from one press:
 *
 *   1. JOBWORK COPY travels with the goods and comes back with them. It
 *      carries the boxes where returns are written.
 *   2. OFFICE COPY stays here, for the receiver's signature.
 *
 * The QR is only the challan number. Fewer characters make bigger
 * squares, and it is read off a photograph of the whole page.
 */

import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";

import { requireAuth } from "@/lib/auth";
import { canAuditGate } from "@/lib/gate-access";
import { loadChallan } from "@/app/(app)/gate/_data";
import { PrintBtn } from "./print-btn";

export const dynamic = "force-dynamic";

const day = (d: string) =>
  new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

export default async function PrintGateChallan({ params }: { params: Promise<{ id: string }> }) {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) redirect("/gate");
  const { id } = await params;
  const d = await loadChallan(id);
  if (!d || d.challan.cancelled_at) notFound();
  const c = d.challan;
  const qr = await QRCode.toString(c.challan_no, { type: "svg", errorCorrectionLevel: "Q", margin: 2 });

  const copy = (travels: boolean) => {
    const boxes = travels && c.returnable;
    // One code is one piece: back or broken, there is nothing to count.
    const coded = c.items.every((i) => i.code);
    return (
      <section className="sheet">
        <div className="which">{travels ? (c.returnable ? "JOBWORK COPY: goes with the goods and comes back with them" : "RECEIVER'S COPY") : "OFFICE COPY"}</div>
        <div className="head">
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-mtcpl.png" alt="MTCPL" className="logo" />
            <div className="cn">MATESHWARI TEMPLE CONSTRUCTION PVT LTD</div>
            <div className="cl">G-109, RIICO Ind. Area, Sirohi Road, Teh. Pindwara, Dist. Sirohi, Rajasthan</div>
            <div className="cl">759 759 1188 · temple@mtcpl.co</div>
          </div>
          <div className="qrbox">
            <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} />
            <div className="no">{c.challan_no}</div>
          </div>
        </div>

        <div className="meta">
          <div className="wide"><span>To</span><b>{c.party}</b>{[c.party_address, c.party_phone].filter(Boolean).join(" · ")}</div>
          <div><span>Date</span><b>{day(c.created_at)}</b></div>
          <div><span>Reason</span><b>{c.purpose}</b></div>
          <div><span>Vehicle</span><b>{c.vehicle_no ?? "\u00a0"}</b></div>
          <div><span>Expected back</span><b>{c.returnable ? (c.expected_back ? day(c.expected_back) : "\u00a0") : "Not returnable"}</b></div>
        </div>

        <table>
          <thead>
            <tr>
              <th className="s">#</th><th>Item</th><th className="q">Sent</th>
              {boxes ? coded
                ? <><th className="b">Back ✓</th><th className="b">Broken ✓</th></>
                : <><th className="b">All back ✓</th><th className="b">Came back</th><th className="b">Broken</th><th className="b">Missing</th></> : null}
            </tr>
          </thead>
          <tbody>
            {c.items.map((it, i) => (
              <tr key={i}>
                <td className="s">{i + 1}</td>
                <td>{it.code ? <><b className="code">{it.code}</b> {it.name}</> : <b>{it.name}</b>}{it.remark ? ` · ${it.remark}` : ""}</td>
                <td className="q"><b>{it.qty}</b> {it.unit}</td>
                {boxes ? coded
                  ? <><td className="b"><i /></td><td className="b"><i /></td></>
                  : <><td className="b"><i /></td><td className="b" /><td className="b" /><td className="b" /></> : null}
              </tr>
            ))}
          </tbody>
        </table>

        {boxes ? (
          <div className="how">
            {coded ? (
              <><b>When the pieces come back:</b> tick <b>Back</b> on this paper, or write their codes on an entry slip.
              Pieces that come later without this paper only need the slip.</>
            ) : (
              <><b>When the goods come back:</b> tick <b>All back</b> if every piece of that line returned. If not, write how many
              came back, how many are broken and how many are missing. On a second trip, write the new total.
              {c.items.some((i) => i.code) ? " Pieces with a code can also be written on an entry slip." : null}</>
            )}
          </div>
        ) : null}
        {c.note ? <div className="how"><b>Note:</b> {c.note}</div> : null}
        <div className="signs"><div>Prepared by</div><div>Gate</div><div>Received by</div></div>
      </section>
    );
  };

  return (
    <>
      <style>{`
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: -apple-system, "Segoe UI", Arial, sans-serif; color: #111; background: #ddd; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.bar { background: #1a1a1a; color: #fff; padding: 10px 24px; display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
.sheet { width: 210mm; max-width: 100%; min-height: 296mm; margin: 14px auto; background: #fff; padding: 11mm; display: flex; flex-direction: column; }
.which { border: 1.5px solid #111; text-align: center; font-size: 11.5px; font-weight: 800; letter-spacing: .04em; padding: 5px; margin-bottom: 11px; }
.head { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid #111; padding-bottom: 9px; }
.logo { height: 52px; width: auto; display: block; margin-bottom: 6px; }
.cn { font-size: 15px; font-weight: 800; }
.cl { font-size: 11px; color: #444; margin-top: 2px; }
.qrbox { text-align: center; flex: 0 0 auto; }
.qr svg { width: 34mm; height: 34mm; display: block; margin: 0 auto; }
.no { font-size: 17px; font-weight: 800; font-variant-numeric: tabular-nums; }
.meta { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #999; margin: 11px 0; font-size: 11.5px; }
.meta > div { padding: 6px 9px; border-right: 1px solid #ccc; }
.meta > div:last-child { border-right: none; }
.meta .wide { grid-column: 1 / -1; border-right: none; border-bottom: 1px solid #ccc; }
.meta span { display: block; font-size: 10px; color: #555; }
.meta b { display: block; font-size: 13.5px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { border: 1px solid #555; padding: 6px 8px; text-align: left; }
th { font-size: 11px; background: #eee; }
td { height: 9.5mm; }
.code { font-size: 14.5px; margin-right: 5px; white-space: nowrap; }
.s { width: 9mm; text-align: center; }
.q { width: 24mm; text-align: right; white-space: nowrap; }
.b { width: 19mm; text-align: center; }
.b i { display: inline-block; width: 6mm; height: 6mm; border: 1.5px solid #111; vertical-align: middle; }
.how { font-size: 11.5px; line-height: 1.5; margin-top: 9px; }
.signs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 22px; margin-top: auto; padding-top: 14mm; font-size: 11px; }
.signs div { border-top: 1px solid #111; padding-top: 4px; }
@media print {
  @page { size: A4 portrait; margin: 10mm; }
  body { background: #fff; }
  .bar { display: none; }
  .sheet { margin: 0; width: auto; max-width: none; padding: 0; min-height: 274mm; }
  .sheet + .sheet { break-before: page; }
  thead { display: table-header-group; }
  tr, .signs, .how { break-inside: avoid; }
}
`}</style>
      <div className="bar"><span>{c.challan_no} · {c.party}</span><PrintBtn /></div>
      {copy(true)}
      {copy(false)}
    </>
  );
}
