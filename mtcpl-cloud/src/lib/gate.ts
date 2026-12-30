/**
 * Shapes and constants for the gate register (mig 250).
 *
 * A PLAIN module on purpose. The chat screen is a client component and
 * the feed loader is `server-only`; importing the bucket name out of
 * the loader would hand the browser a client-reference proxy that
 * type-checks cleanly and throws the moment it is read. Shared values
 * live here, where both sides may have them.
 */

import type { SlipLine } from "@/lib/gate-codes";

/** The private bucket holding challan photographs. */
export const GATE_BUCKET = "gate-challans";

export type GateDirection = "out" | "in";

export type GateItem = {
  /** A slab code, copied when the challan was made (mig 253), or our own
   *  ITEM number for a piece that had none (254). One code is one piece,
   *  so a coded line always has quantity 1. */
  code?: string;
  name: string;
  qty: number | null;
  unit: string | null;
  remark?: string | null;
};

export type GateRow = {
  id: string;
  direction: GateDirection;
  moved_at: string;
  /** Null until the challan has been read — the gate sends only photos. */
  party: string | null;
  challan_no: string | null;
  vehicle_no: string | null;
  purpose: string | null;
  items: GateItem[];
  note: string | null;
  closes_id: string | null;
  closed_at: string | null;
  closed_by_id: string | null;
  photo_paths: string[];
  /** The challan WE printed (mig 252), when the QR or number matched. */
  challan_id: string | null;
  goods_paths: string[];
  read_status: "pending" | "done" | "failed";
  problems: string[];
  /** What the AI saw ticked on a returning challan. A proposal only. */
  ticks: GateCount[] | null;
  /** The codes written on an entry slip, and the stones they matched. */
  slip: SlipLine[] | null;
  recorded_by: string | null;
  created_at: string;
  updated_at: string;
};

/** A row dressed for the screen: signed photo links and a person's name. */
export type GateCard = GateRow & {
  photos: { path: string; url: string | null }[];
  goods: { path: string; url: string | null }[];
  by_name: string | null;
  /** For an 'in': the challan + date of the 'out' it brings back. */
  closes_label: string | null;
};

/** Normalise whatever is in the jsonb into the shape the screen expects. */
export function readItems(raw: unknown): GateItem[] {
  if (!Array.isArray(raw)) return [];
  const out: GateItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim() : "";
    if (!name) continue;
    const q = o.qty;
    const qty =
      typeof q === "number" && Number.isFinite(q)
        ? q
        : typeof q === "string" && q.trim() !== "" && Number.isFinite(Number(q))
          ? Number(q)
          : null;
    const code = typeof o.code === "string" ? o.code.trim().toUpperCase().slice(0, 40) : "";
    out.push({
      ...(code ? { code } : {}),
      name: name.slice(0, 160),
      qty: code ? 1 : qty,
      unit: typeof o.unit === "string" && o.unit.trim() ? o.unit.trim().slice(0, 20) : null,
      remark: typeof o.remark === "string" && o.remark.trim() ? o.remark.trim().slice(0, 200) : null,
    });
  }
  return out;
}

// ── Challans we print ourselves (mig 252) ─────────────────────────
//
// Standalone on purpose. Daksh: "this is completely new thing not
// linked with our cnc, slabs code." Since mig 253 a line may carry a
// slab CODE, picked from the slab list. It is read and copied; nothing
// here ever changes a slab.

export type GateChallan = {
  id: string;
  challan_no: string;
  party: string;
  party_phone: string | null;
  party_address: string | null;
  vehicle_no: string | null;
  purpose: string;
  returnable: boolean;
  expected_back: string | null;
  items: GateItem[];
  note: string | null;
  left_at: string | null;
  /** The office typed the date off the gate sheet (mig 257). */
  left_by_hand: string | null;
  last_in_at: string | null;
  last_checked_at: string | null;
  settled_at: string | null;
  cancelled_at: string | null;
  created_by: string | null;
  created_at: string;
};

/** One line of one count. `line` is the index into the challan's items. */
export type GateCount = { line: number; back: number; broken: number; missing: number };

export type GateReturn = {
  id: string;
  challan_id: string;
  movement_id: string | null;
  lines: GateCount[];
  note: string | null;
  confirmed_by: string | null;
  /** Booked from an entry slip, not counted by a person. */
  by_slip: boolean;
  /** The date stamped on the gate sheet (mig 257); null = when entered. */
  came_on: string | null;
  created_at: string;
};

/** When it came back, as a moment. Noon, so no timezone moves the day. */
export const cameAt = (r: Pick<GateReturn, "came_on" | "created_at">) =>
  r.came_on ? new Date(`${r.came_on}T12:00:00+05:30`).toISOString() : r.created_at;

/** A moment as an Indian calendar date, YYYY-MM-DD. */
export const istDay = (d: string | number | Date) =>
  new Date(d).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** The big number on the gate sheet, also written on the stone:
 *  GC-2627-0047 is 47. */
export const sheetNo = (challanNo: string) => String(Number(challanNo.split("-").pop()) || challanNo);

/** Lines on one printed gate sheet, each tall enough for a date stamp. */
export const SHEET_LINES = 12;

/** A piece we numbered ourselves, not a slab (mig 254). */
export const isOwnCode = (code: string | undefined) => !!code?.startsWith("ITEM-");

/** Things counted one by one get a code each. Weights and bags do not:
 *  there is no single piece to write a code on. */
export const isPieces = (it: Pick<GateItem, "code" | "unit" | "qty">) =>
  !it.code && /^(nos?|pcs?|pieces?)?\.?$/i.test((it.unit ?? "").trim())
  && it.qty !== null && it.qty > 0 && Number.isInteger(it.qty);

/** Lines on one challan, each coded piece being a line. */
export const MAX_LINES = 100;

/** "ROHTAK-0566-19 JALI", or "10 Plate" when it has no code. */
export const itemText = (it: GateItem, qty = it.qty) => (it.code ? `${it.code} ${it.name}` : `${qty} ${it.name}`);

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Everything counted so far, per line, and what is still outside. */
export function tally(items: GateItem[], returns: Pick<GateReturn, "lines">[]) {
  return items.map((it, line) => {
    const t = { back: 0, broken: 0, missing: 0 };
    for (const r of returns) {
      for (const l of r.lines ?? []) {
        if (l.line !== line) continue;
        t.back += Number(l.back) || 0;
        t.broken += Number(l.broken) || 0;
        t.missing += Number(l.missing) || 0;
      }
    }
    const sent = it.qty ?? 0;
    return {
      sent,
      back: r3(t.back),
      broken: r3(t.broken),
      missing: r3(t.missing),
      out: r3(sent - t.back - t.broken - t.missing),
    };
  });
}

export type ChallanState = "cancelled" | "done" | "check" | "out" | "ready";

/** Where a challan stands. "check" = goods came in and nobody has counted. */
export function challanState(
  c: Pick<GateChallan, "cancelled_at" | "settled_at" | "last_in_at" | "last_checked_at" | "left_at">,
): ChallanState {
  if (c.cancelled_at) return "cancelled";
  if (c.settled_at) return "done";
  if (c.last_in_at && (!c.last_checked_at || Date.parse(c.last_checked_at) < Date.parse(c.last_in_at))) return "check";
  if (c.left_at) return "out";
  return "ready";
}

/** Our own number anywhere inside a QR, a URL or a line of handwriting. */
export function findChallanNo(text: string | null | undefined): string | null {
  const m = /GC\s*-?\s*(\d{4})\s*-?\s*(\d{4,})/i.exec(text ?? "");
  return m ? `GC-${m[1]}-${m[2]}` : null;
}
