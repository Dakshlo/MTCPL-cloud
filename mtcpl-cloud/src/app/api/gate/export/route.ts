// ──────────────────────────────────────────────────────────────────
// /api/gate/export — the gate register as .xlsx (mig 250)
//
// This route is the reason the whole module exists. Daksh: "in month
// end they sit and maintain the excel manually cause challans are so
// unorganized." Nobody sits now — the register is already the data.
//
// ONE ROW PER ITEM LINE, not per challan. A challan with six items
// becomes six rows carrying the same challan columns, because that is
// the shape a pivot table wants and a pivot is what a month-end review
// actually does with this. The same decision the CNC raw export made.
//
// ?from=YYYY-MM-DD&to=YYYY-MM-DD, both optional; the default is the
// current Indian calendar month.
//
// A second sheet (mig 252) carries our own challans, one row per item
// with what came back, broke, went missing and is still outside.
//
// Office only (developer / owner). The gate man records;
// he does not pull the register.
// ──────────────────────────────────────────────────────────────────

import { NextResponse, type NextRequest } from "next/server";
import ExcelJS from "exceljs";

import { requireAuth } from "@/lib/auth";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canAuditGate } from "@/lib/gate-access";
import { challanState, readItems, tally, type GateItem } from "@/lib/gate";
import { codesOutside } from "@/lib/gate-read";
import { loadChallans } from "@/app/(app)/gate/_data";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Excel chokes on control characters in a free-text cell. */
const clean = (v: string | null | undefined) =>
  (v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").slice(0, 2000);

/** Today in India. The server runs in UTC and a challan at 9pm must
 *  not land in yesterday's month. */
function istToday(): Date {
  return new Date(Date.now() + 5.5 * 3_600_000);
}

const HEADERS = [
  ["Date", 12],
  ["Time", 9],
  ["Exit / Entry", 11],
  ["Party", 30],
  ["Challan no.", 15],
  ["Vehicle", 14],
  ["Why", 12],
  ["Code", 18],
  ["Item", 34],
  ["Qty", 10],
  ["Unit", 9],
  ["Remark", 22],
  ["Returned", 12],
  ["Note", 30],
  ["Recorded by", 18],
  ["Photos", 9],
  ["To check", 34],
] as const;

export async function GET(req: NextRequest) {
  const { profile } = await requireAuth();
  if (!canAuditGate(profile)) {
    return NextResponse.json({ ok: false, error: "Not allowed." }, { status: 403 });
  }
  const admin = createAdminSupabaseClient();

  const sp = req.nextUrl.searchParams;
  const now = istToday();
  const defFrom = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.get("from") ?? "") ? sp.get("from")! : defFrom;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.get("to") ?? "")
    ? sp.get("to")!
    : now.toISOString().slice(0, 10);

  // IST day boundaries expressed in UTC: 00:00 IST is 18:30 UTC the
  // evening before, which is why this is not just `${from}T00:00Z`.
  const startUtc = new Date(`${from}T00:00:00+05:30`).toISOString();
  const endUtc = new Date(`${to}T23:59:59.999+05:30`).toISOString();

  // Paginated: PostgREST silently truncates an uncapped select at 1000
  // rows, and a busy gate clears that inside a quarter.
  type Row = {
    id: string;
    direction: string;
    moved_at: string;
    party: string | null;
    challan_no: string | null;
    vehicle_no: string | null;
    purpose: string | null;
    items: unknown;
    note: string | null;
    closed_at: string | null;
    photo_paths: string[] | null;
    goods_paths: string[] | null;
    problems: string[] | null;
    recorded_by: string | null;
  };
  const rows: Row[] = [];
  const CHUNK = 1000;
  for (let page = 0; ; page++) {
    const { data, error } = await admin
      .from("gate_movements")
      .select(
        "id, direction, moved_at, party, challan_no, vehicle_no, purpose, items, note, closed_at, photo_paths, goods_paths, problems, recorded_by",
      )
      .gte("moved_at", startUtc)
      .lte("moved_at", endUtc)
      .order("moved_at", { ascending: true })
      .range(page * CHUNK, page * CHUNK + CHUNK - 1);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    const batch = (data ?? []) as unknown as Row[];
    rows.push(...batch);
    if (batch.length < CHUNK) break;
    if (page > 40) break; // 40k crossings in one range: something is wrong
  }

  const ids = [...new Set(rows.map((r) => r.recorded_by).filter(Boolean) as string[])];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data } = await admin.from("profiles").select("id, full_name").in("id", ids);
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) {
      if (p.full_name) names.set(p.id, p.full_name);
    }
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "MTCPL";
  wb.created = new Date();
  // NOTE: no outlineProperties here. Setting those alongside pageSetup
  // corrupts the file and Excel refuses to open it.
  const ws = wb.addWorksheet("Gate register", {
    views: [{ state: "frozen", ySplit: 2 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const NCOLS = HEADERS.length;
  ws.columns = HEADERS.map(([h, w]) => ({ header: h, width: w }));

  const title = ws.getRow(1);
  title.getCell(1).value = `Gate register · ${from} to ${to}`;
  title.getCell(1).font = { bold: true, size: 13 };
  ws.mergeCells(1, 1, 1, NCOLS);
  title.height = 22;

  const head = ws.getRow(2);
  HEADERS.forEach(([h], i) => {
    const c = head.getCell(i + 1);
    c.value = h;
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF6B5220" } };
    c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  head.height = 20;

  // A coded stone is judged on its own: four of ten back is four "Yes",
  // not ten "Still out".
  const away = new Set((await codesOutside(admin)).map((o) => `${o.challan_no} ${o.code}`));

  let r = 3;
  let lines = 0;
  for (const row of rows) {
    const items = readItems(row.items);
    const d = new Date(row.moved_at);
    const stamp = {
      date: d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
      time: d.toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }),
    };
    // A crossing with no readable item line still belongs in the
    // register — exporting nothing for it would hide it.
    const list: GateItem[] = items.length ? items : [{ name: "(no item written)", qty: null, unit: null, remark: null }];

    for (const it of list) {
      const out = row.direction === "out";
      const back = !!row.closed_at || (!!it.code && !away.has(`${row.challan_no} ${it.code}`));
      ws.getRow(r).values = [
        stamp.date,
        stamp.time,
        out ? "EXIT" : "ENTRY",
        clean(row.party),
        clean(row.challan_no),
        clean(row.vehicle_no),
        clean(row.purpose),
        clean(it.code),
        clean(it.name),
        it.qty,
        clean(it.unit),
        clean(it.remark ?? null),
        out ? (back ? "Yes" : "Still out") : "",
        clean(row.note),
        row.recorded_by ? (names.get(row.recorded_by) ?? "") : "",
        (row.photo_paths ?? []).length + (row.goods_paths ?? []).length || "",
        clean((row.problems ?? []).join("; ")),
      ];
      const rr = ws.getRow(r);
      // Tint the direction cell so a month reads at a glance without
      // anyone having to sort it first.
      rr.getCell(3).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: out ? "FFF6E7CF" : "FFDCEFE2" },
      };
      rr.getCell(3).alignment = { horizontal: "center" };
      rr.getCell(10).numFmt = "#,##0.##";
      if (out && !back) {
        rr.getCell(13).font = { color: { argb: "FFA9601A" }, bold: true };
      }
      r++;
      lines++;
    }
  }

  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: NCOLS } };

  // ── Sheet 2: our own challans, line by line ─────────────────────
  // Made in this range, or still open from before it: an item outside
  // since last month is exactly what a month-end review is looking for.
  const cs = wb.addWorksheet("Challans", { views: [{ state: "frozen", ySplit: 1 }] });
  cs.columns = [
    ["Challan no.", 15], ["Made", 12], ["Party", 30], ["Reason", 12], ["Left", 12], ["Last entry", 12],
    ["Status", 13], ["Code", 18], ["Item", 34], ["Size / remark", 22], ["Unit", 9], ["Sent", 10], ["Came back", 11],
    ["Broken", 10], ["Missing", 10], ["Still outside", 13], ["Back on", 12],
  ].map(([header, width]) => ({ header: header as string, width: width as number }));
  cs.getRow(1).font = { bold: true };
  const ymd = (v: string | null) =>
    v ? new Date(v).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "";
  const STATUS = { ready: "Not left", out: "Outside", check: "To count", done: "Finished", cancelled: "Cancelled" };
  for (const c of (await loadChallans({ from: startUtc, to: endUtc })).reverse()) {
    const st = challanState(c);
    const t = tally(c.items, c.returns);
    c.items.forEach((it, i) => {
      const track = c.returnable && !!c.left_at;
      cs.addRow([
        c.challan_no, ymd(c.created_at), clean(c.party), clean(c.purpose), ymd(c.left_at),
        // An entry slip names no challan, so its count is the entry.
        ymd([c.last_in_at, ...c.returns.map((x) => x.created_at)].filter((x): x is string => !!x).sort().pop() ?? null),
        STATUS[st], clean(it.code), clean(it.name), clean(it.remark), clean(it.unit), it.qty,
        track ? t[i].back : "", track ? t[i].broken : "", track ? t[i].missing : "", track ? t[i].out : "",
        ymd(c.returns.filter((r) => r.lines.some((l) => l.line === i)).map((r) => r.created_at).sort().pop() ?? null),
      ]);
    });
  }
  cs.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 17 } };

  const buf = await wb.xlsx.writeBuffer();
  const body = buf instanceof Uint8Array ? buf : new Uint8Array(buf as ArrayBuffer);

  void logAudit(profile.id, "gate_register_exported", "report", `${from}_${to}`, {
    crossings: rows.length,
    item_lines: lines,
    from,
    to,
  });

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="MTCPL-Gate-Register-${from}-to-${to}.xlsx"`,
      "Cache-Control": "no-store, must-revalidate",
    },
  });
}
