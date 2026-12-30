/**
 * The printed challan (mig 252). Two A4 pages from one press:
 *
 *   1. JOBWORK COPY travels with the goods and comes back with them.
 *   2. GATE COPY stays at the gate and IS the register page (mig 257):
 *      one file per vendor, open sheets in the red part, finished ones
 *      in the green. The man there ticks, stamps a date and signs; he
 *      never copies a code. The office needs no paper, it has this row.
 *
 * Lines are never left blank on a gate copy: an empty line is an
 * invitation to write new goods on an old sheet.
 *
 * The QR is only the challan number. Fewer characters make bigger
 * squares, and it is read off a photograph of the whole page.
 */

import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";

import { requireAuth } from "@/lib/auth";
import { canAuditGate } from "@/lib/gate-access";
import { cameAt, sheetNo, SHEET_LINES } from "@/lib/gate";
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

  const no = sheetNo(c.challan_no);

  const jobworkCopy = () => {
    const boxes = c.returnable;
    // One code is one piece: back or broken, there is nothing to count.
    const coded = c.items.every((i) => i.code);
    return (
      <section className="sheet">
        <div className="which">{c.returnable ? "JOBWORK COPY: goes with the goods and comes back with them" : "RECEIVER'S COPY"}</div>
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
            <div className="big">{no}</div>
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
            <b>When the goods come back, send this paper with them</b> and {coded ? <>tick <b>Back</b></> : "write how many came"}.
            They can come in more than one trip.
            <div className="hi" lang="hi">माल वापस भेजते समय यह कागज़ साथ भेजें। माल एक से ज़्यादा बार में भी भेज सकते हैं।</div>
          </div>
        ) : null}
        {c.note ? <div className="how"><b>Note:</b> {c.note}</div> : null}
        <div className="signs"><div>Prepared by</div><div>Gate</div><div>Received by</div></div>
      </section>
    );
  };

  // ── The register page ──────────────────────────────────────────
  // A date already typed into the software is printed in its place, so
  // a lost sheet can be printed again and carry on from there.
  const came = (i: number) => {
    const hit = c.returnable && c.items[i].code
      ? d.returns.find((x) => x.lines.some((l) => l.line === i && (l.back || l.broken || l.missing))) : undefined;
    const l = hit?.lines.find((x) => x.line === i);
    return hit && l ? { on: day(cameAt(hit)), broken: !!l.broken, missing: !!l.missing } : null;
  };
  const pages = Array.from({ length: Math.ceil(c.items.length / SHEET_LINES) }, (_, k) =>
    c.items.slice(k * SHEET_LINES, (k + 1) * SHEET_LINES).map((it, j) => ({ it, i: k * SHEET_LINES + j })));

  const gateCopy = (lines: (typeof pages)[number], k: number) => (
    <section className="sheet" key={`g${k}`}>
      <div className="gs">
        <div className="gtop">
          <div className="gl">
            <div className="gt">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo-mtcpl.png" alt="MTCPL" />
              <b lang="hi">गेट कॉपी</b> <span>GATE COPY</span>
            </div>
            <div className="gparty"><span><i lang="hi">पार्टी</i> · Vendor</span><b>{c.party}</b></div>
          </div>
          <div className="gnum">
            <span><i lang="hi">नंबर</i> · No.</span>
            <b className={no.length > 3 ? "long" : undefined}>{no}</b>
            {pages.length > 1 ? <span>Page {k + 1} of {pages.length}</span> : null}
          </div>
        </div>
        <div className="gmeta">
          <div><span><i lang="hi">चालान</i> · Challan</span><b>{c.challan_no}</b></div>
          <div><span><i lang="hi">तारीख़</i> · Date</span><b>{day(c.created_at)}</b></div>
          <div><span><i lang="hi">गाड़ी</i> · Vehicle</span><b>{c.vehicle_no ?? "\u00a0"}</b></div>
          <div><span><i lang="hi">काम</i> · Work</span><b>{c.purpose}</b></div>
          {c.returnable
            ? <div><span><i lang="hi">कब तक</i> · Due back</span><b>{c.expected_back ? day(c.expected_back) : "\u00a0"}</b></div>
            : <div><span><i lang="hi">वापस नहीं आएगा</i></span><b>Not coming back</b></div>}
        </div>
        <table className="gtb">
          <thead>
            <tr>
              <th className="s">#</th>
              <th className="gc1"><i lang="hi">कोड</i><em>Code</em></th>
              <th><i lang="hi">सामान, साइज़</i><em>Item, size</em></th>
              <th className="gx"><i lang="hi">गया ✓</i><em>Gone</em></th>
              {c.returnable ? (
                <>
                  <th className="gst"><i lang="hi">वापस आया</i><em>Came back: stamp the date</em></th>
                  <th className="gx"><i lang="hi">टूटा ✓</i><em>Broken</em></th>
                  <th className="gsg"><i lang="hi">साइन</i><em>Gate sign</em></th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {lines.map(({ it, i }) => {
              const x = came(i);
              return (
                <tr key={i}>
                  <td className="s">{i + 1}</td>
                  <td className="gc1">{it.code ?? `${it.qty}${it.unit ? ` ${it.unit}` : ""}`}</td>
                  <td>{it.name}{it.remark ? <><br />{it.remark}</> : null}</td>
                  <td className="gx">{c.left_at ? "✓" : <u className="box" />}</td>
                  {c.returnable ? (
                    <>
                      <td className="gst">{x ? (x.missing ? `Missing ${x.on}` : x.on) : null}</td>
                      <td className="gx">{x?.broken ? "✓" : <u className="box" />}</td>
                      <td className="gsg" />
                    </>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
        {c.returnable && c.items.some((i) => !i.code) ? (
          <div className="ghint"><i lang="hi">थोड़ा माल आए तो मुहर के पास लिखो कितना आया</i> · If only part of a line comes, write how much beside the stamp.</div>
        ) : null}
        {k === pages.length - 1 ? (
          <div className="gend">
            <div><span><i lang="hi">ले जाने वाले का साइन</i> · Taken by (driver or vendor)</span></div>
            <div className="cl">{c.returnable
              ? <span><i lang="hi">हर लाइन में तारीख़ आ गई? यहाँ मुहर, फिर हरे हिस्से में</i> · Every line has a date: stamp here, move to GREEN</span>
              : <span><i lang="hi">सीधे हरे हिस्से में रखो</i> · File in the GREEN part</span>}</div>
          </div>
        ) : null}
      </div>
    </section>
  );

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
.big { font-size: 34px; font-weight: 900; line-height: 1.1; border: 2.5px solid #111; margin-top: 5px; padding: 1px 6px; font-variant-numeric: tabular-nums; }
.hi { margin-top: 3px; font-size: 13px; }
i[lang="hi"], b[lang="hi"], .hi { font-family: "Kohinoor Devanagari", "Nirmala UI", "Noto Sans Devanagari", Mangal, sans-serif; font-style: normal; }
/* The wide left side is for the two punched holes. */
.gs { border: 1.6px solid #111; padding: 5mm 5mm 5mm 15mm; }
.gtop { display: flex; justify-content: space-between; gap: 6mm; }
.gl { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; }
.gt { display: flex; align-items: center; gap: 3mm; font-size: 12pt; }
.gt img { height: 11mm; width: auto; margin-right: 2mm; }
.gt span { font-size: 9.5pt; font-weight: 700; color: #555; }
.gparty span, .gnum span, .gmeta span, .gend span { display: block; font-size: 8pt; color: #444; line-height: 1.4; }
.gparty b { display: block; font-size: 19pt; line-height: 1.25; border-bottom: 1px solid #aaa; overflow-wrap: anywhere; }
.gnum { flex: 0 0 auto; border: 2.4px solid #111; min-width: 40mm; text-align: center; padding: 1.5mm 3mm; }
.gnum b { display: block; font-size: 44pt; font-weight: 900; line-height: 1.05; font-variant-numeric: tabular-nums; }
.gnum b.long { font-size: 32pt; line-height: 1.3; }
.gmeta { display: grid; grid-template-columns: 1.25fr 1.1fr 1.25fr .95fr 1.15fr; margin: 3.5mm 0; border: 1px solid #888; }
.gmeta div { padding: 1.4mm 2mm; border-right: 1px solid #bbb; min-width: 0; }
.gmeta div:last-child { border-right: none; }
.gmeta b { font-size: 10pt; overflow-wrap: anywhere; }
.gtb { table-layout: fixed; }
.gtb th { font-size: 10pt; padding: 1.4mm 1.6mm; line-height: 1.25; vertical-align: top; background: #efebe4; }
.gtb th em { display: block; font-size: 7.5pt; font-weight: 500; font-style: normal; color: #444; }
.gtb td { height: 13mm; padding: 0 1.8mm; font-size: 9.6pt; line-height: 1.35; overflow-wrap: anywhere; }
.gtb .s { width: 7.5mm; padding-left: 0; padding-right: 0; text-align: center; }
.gtb .gc1 { width: 37mm; }
.gtb td.gc1 { font-size: 11.4pt; font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
.gtb .gx { width: 15.5mm; text-align: center; padding-left: 0; padding-right: 0; }
.gtb .gst { width: 38mm; text-align: center; }
.gtb .gsg { width: 20mm; text-align: center; padding-left: 0; padding-right: 0; }
.box { display: inline-block; width: 6mm; height: 6mm; border: 1.4px solid #111; text-decoration: none; vertical-align: middle; }
.ghint { font-size: 9pt; margin-top: 2.5mm; }
.gend { display: grid; grid-template-columns: 1fr 1.25fr; margin-top: 3.5mm; border: 1px solid #888; }
.gend div { padding: 1.6mm 2.2mm; min-height: 20mm; }
.gend .cl { border-left: 4px solid #1b7a3d; }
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
  tr, .signs, .how, .gend { break-inside: avoid; }
}
`}</style>
      <div className="bar"><span>{c.challan_no} · {c.party}</span><PrintBtn /></div>
      {jobworkCopy()}
      {pages.map(gateCopy)}
    </>
  );
}
