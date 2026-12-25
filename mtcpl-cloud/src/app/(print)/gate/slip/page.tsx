/**
 * Blank entry slips (mig 253). Two to an A4 page, cut across the middle.
 *
 * For a man who can copy a code off a stone and nothing more. One box
 * per character, because separate characters are what a photograph can
 * be read from; joined-up writing is not. Every slab code in the system
 * fits 6 letters, 4 digits and 2 digits.
 *
 * No printed example: a code printed on the form could be read as one.
 */

import { redirect } from "next/navigation";

import { requireAuth } from "@/lib/auth";
import { canAuditGate } from "@/lib/gate-access";
import { PrintBtn } from "../challans/[id]/print/print-btn";

export const dynamic = "force-dynamic";
export const metadata = { title: "Entry slips · MTCPL" };

const ROWS = 9;
const boxes = (n: number) => Array.from({ length: n }, (_, i) => <i key={i} />);

function Slip() {
  return (
    <section className="slip">
      <div className="top">
        <div><b>आवक पर्ची</b> ENTRY SLIP</div>
        <div className="how">पत्थर का कोड लिखें और फोटो लें</div>
      </div>
      <div className="row cap">
        <span className="n" />
        <span className="g6">मंदिर / Temple</span><span className="d" />
        <span className="g4">नंबर / Number</span><span className="d" />
        <span className="g2">पीस / Piece</span>
        <span className="bk">टूटा / Broken</span>
      </div>
      {Array.from({ length: ROWS }, (_, r) => (
        <div key={r} className="row">
          <span className="n">{r + 1}</span>
          <span className="g6">{boxes(6)}</span><span className="d">–</span>
          <span className="g4">{boxes(4)}</span><span className="d">–</span>
          <span className="g2">{boxes(2)}</span>
          <span className="bk"><i /></span>
        </div>
      ))}
    </section>
  );
}

export default async function EntrySlips() {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) redirect("/gate");
  return (
    <>
      <style>{`
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: -apple-system, "Segoe UI", "Noto Sans Devanagari", Arial, sans-serif; color: #111; background: #ddd; }
.bar { background: #1a1a1a; color: #fff; padding: 10px 24px; display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
.page { width: 210mm; max-width: 100%; margin: 14px auto; background: #fff; padding: 8mm 10mm; }
.slip { height: 138mm; overflow: hidden; }
.slip + .slip { border-top: 1px dashed #777; padding-top: 5mm; margin-top: 1mm; }
.top { display: flex; justify-content: space-between; align-items: baseline; font-size: 14px; border-bottom: 2px solid #111; padding-bottom: 2mm; margin-bottom: 2mm; }
.top b { font-size: 19px; margin-right: 6px; }
.how { font-size: 15px; font-weight: 700; }
.row { display: flex; align-items: center; height: 11.9mm; }
.row.cap { height: 6mm; font-size: 11px; font-weight: 700; text-align: center; }
.n { width: 8mm; font-size: 12px; color: #555; }
.g6 { width: 63mm; } .g4 { width: 42mm; } .g2 { width: 21mm; }
.g6, .g4, .g2 { display: flex; justify-content: center; }
.d { width: 6mm; text-align: center; font-weight: 800; }
.row i { width: 10.5mm; height: 10.2mm; border: 1px solid #555; margin-left: -1px; display: block; }
.bk { width: 26mm; margin-left: auto; display: flex; justify-content: center; }
@media print {
  @page { size: A4 portrait; margin: 8mm 10mm; }
  body { background: #fff; }
  .bar { display: none; }
  .page { width: auto; max-width: none; margin: 0; padding: 0; }
  .slip { break-inside: avoid; height: 134mm; }
}
`}</style>
      <div className="bar"><span>Entry slips. Print many, cut each page across the middle, keep them at the gate.</span><PrintBtn /></div>
      <div className="page"><Slip /><Slip /></div>
    </>
  );
}
