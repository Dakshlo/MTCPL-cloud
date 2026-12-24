/**
 * Shapes and constants for the gate register (mig 250).
 *
 * A PLAIN module on purpose. The chat screen is a client component and
 * the feed loader is `server-only`; importing the bucket name out of
 * the loader would hand the browser a client-reference proxy that
 * type-checks cleanly and throws the moment it is read. Shared values
 * live here, where both sides may have them.
 */

/** The private bucket holding challan photographs. */
export const GATE_BUCKET = "gate-challans";

export type GateDirection = "out" | "in";

export type GateItem = {
  name: string;
  qty: number | null;
  unit: string | null;
  remark?: string | null;
};

export type GateRow = {
  id: string;
  direction: GateDirection;
  moved_at: string;
  party: string;
  challan_no: string | null;
  vehicle_no: string | null;
  purpose: string | null;
  items: GateItem[];
  note: string | null;
  closes_id: string | null;
  closed_at: string | null;
  closed_by_id: string | null;
  photo_paths: string[];
  recorded_by: string | null;
  created_at: string;
  updated_at: string;
};

/** A row dressed for the screen: signed photo links and a person's name. */
export type GateCard = GateRow & {
  photos: { path: string; url: string | null }[];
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
    out.push({
      name: name.slice(0, 160),
      qty,
      unit: typeof o.unit === "string" && o.unit.trim() ? o.unit.trim().slice(0, 20) : null,
      remark: typeof o.remark === "string" && o.remark.trim() ? o.remark.trim().slice(0, 200) : null,
    });
  }
  return out;
}
