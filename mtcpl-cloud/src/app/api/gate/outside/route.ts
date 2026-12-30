// ──────────────────────────────────────────────────────────────────
// /api/gate/outside — what every vendor still has of ours, as .xlsx
//
// The month-end sheet nobody has to make by hand any more. The gate
// works on paper (mig 257); the office types the stamped dates in, and
// whatever has no date is still outside.
//
//   Vendors             one row each: how many pieces, since when, how late
//   Still outside       one row per piece, vendor in a column, so it can
//                       be filtered to one vendor and signed
//   Not marked as gone  challans nobody has said went out. Listed rather
//                       than dropped: they are the reason a total could
//                       be short, and a short total must not look whole.
//
// Office only, like the register export beside it.
// ──────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import ExcelJS from "exceljs";

import { requireAuth } from "@/lib/auth";
import { canAuditGate } from "@/lib/gate-access";
import { istDay, sheetNo, tally } from "@/lib/gate";
import { loadChallans } from "@/app/(app)/gate/_data";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const clean = (v: string | null | undefined) =>
  (v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").slice(0, 2000);
/** A real Excel date. ExcelJS writes the UTC day, so give it that one. */
const xl = (ymd: string | null) => (ymd ? new Date(`${ymd}T00:00:00Z`) : null);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** "PINTU BHAI" and "Pintu  bhai" are one vendor. */
const key = (party: string) => party.trim().replace(/\s+/g, " ").toUpperCase();

export async function GET() {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) {
    return NextResponse.json({ ok: false, error: "Not allowed." }, { status: 403 });
  }
  const today = istDay(Date.now());
  const open = (await loadChallans()).filter((c) => !c.settled_at && !c.cancelled_at);

  const lines = open.filter((c) => c.left_at && c.returnable).flatMap((c) => {
    const t = tally(c.items, c.returns);
    const went = istDay(c.left_at!);
    return c.items.map((it, i) => ({
      k: key(c.party), party: c.party.trim(), phone: c.party_phone, sheet: sheetNo(c.challan_no), challan: c.challan_no,
      purpose: c.purpose, it, out: t[i].out, went, days: daysBetween(went, today), due: c.expected_back,
      late: c.expected_back && c.expected_back < today ? daysBetween(c.expected_back, today) : 0,
    })).filter((l) => l.out > 0);
  }).sort((a, b) => a.k.localeCompare(b.k) || a.went.localeCompare(b.went) || a.challan.localeCompare(b.challan));

  const wb = new ExcelJS.Workbook();
  wb.creator = "MTCPL";
  wb.created = new Date();
  // No outlineProperties beside pageSetup: that corrupts the file.
  const sheet = (name: string, cols: [string, number][]) => {
    const ws = wb.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: 1 }],
      pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:1" },
    });
    ws.columns = cols.map(([header, width]) => ({ header, width }));
    const h = ws.getRow(1);
    h.font = { bold: true };
    h.height = 20;
    h.eachCell((c) => {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFEBE4" } };
      c.border = { bottom: { style: "thin" } };
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    return ws;
  };
  const DATE = "dd mmm yyyy";
  const RED = { color: { argb: "FFB3261E" }, bold: true };

  // ── One row per vendor ──────────────────────────────────────────
  const v = sheet("Vendors", [["Vendor", 32], ["Phone", 16], ["Open sheets", 12], ["Pieces outside", 15],
    ["Other goods outside", 34], ["Oldest went out", 16], ["Days", 8], ["Pieces late", 12]]);
  const groups = new Map<string, typeof lines>();
  for (const l of lines) groups.set(l.k, [...(groups.get(l.k) ?? []), l]);
  for (const g of groups.values()) {
    const coded = g.filter((l) => l.it.code);
    const row = v.addRow([
      clean(g[0].party), clean(g.find((l) => l.phone)?.phone), new Set(g.map((l) => l.challan)).size, coded.length,
      clean(g.filter((l) => !l.it.code).map((l) => `${l.out}${l.it.unit ? ` ${l.it.unit}` : ""} ${l.it.name}`).join(", ")),
      xl(g[0].went), g[0].days, coded.filter((l) => l.late).length || null,
    ]);
    row.getCell(6).numFmt = DATE;
    row.getCell(8).font = RED;
  }
  if (groups.size > 1) {
    const row = v.addRow(["Total", null, new Set(lines.map((l) => l.challan)).size, lines.filter((l) => l.it.code).length,
      null, null, null, lines.filter((l) => l.it.code && l.late).length || null]);
    row.font = { bold: true };
    row.eachCell((c) => { c.border = { top: { style: "thin" } }; });
  }

  // ── One row per piece ───────────────────────────────────────────
  const o = sheet("Still outside", [["Vendor", 30], ["Sheet no.", 10], ["Challan", 15], ["Code", 18], ["Item", 30],
    ["Size", 18], ["Qty", 8], ["Unit", 8], ["Work", 13], ["Went out", 13], ["Days outside", 12], ["Due back", 13], ["Days late", 10]]);
  for (const l of lines) {
    const row = o.addRow([
      clean(l.party), Number(l.sheet) || l.sheet, l.challan, clean(l.it.code), clean(l.it.name), clean(l.it.remark),
      l.out, clean(l.it.unit), clean(l.purpose), xl(l.went), l.days, xl(l.due), l.late || null,
    ]);
    row.getCell(10).numFmt = DATE;
    row.getCell(12).numFmt = DATE;
    row.getCell(13).font = RED;
  }
  if (!lines.length) o.addRow(["Nothing is outside."]);

  const waiting = open.filter((c) => !c.left_at);
  if (waiting.length) {
    const w = sheet("Not marked as gone", [["Challan", 15], ["Vendor", 32], ["Made", 13], ["Lines", 8], ["Items", 70]]);
    for (const c of waiting) {
      const row = w.addRow([c.challan_no, clean(c.party), xl(istDay(c.created_at)), c.items.length,
        clean(c.items.map((i) => i.code ?? `${i.qty} ${i.name}`).join(", "))]);
      row.getCell(3).numFmt = DATE;
    }
  }

  const buf = await wb.xlsx.writeBuffer();
  void logAudit(profile.id, "gate_outside_exported", "report", today, { lines: lines.length, vendors: groups.size });
  return new NextResponse(buf instanceof Uint8Array ? buf : new Uint8Array(buf as ArrayBuffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="MTCPL-Still-Outside-${today}.xlsx"`,
      "Cache-Control": "no-store, must-revalidate",
    },
  });
}
