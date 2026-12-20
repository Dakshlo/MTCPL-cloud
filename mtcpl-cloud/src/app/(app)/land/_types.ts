import type { Custody } from "@/lib/land-access";

/** One piece of land, as every screen here wants it. */
export type Land = {
  id: string;
  name: string;
  khasra_no: string | null;
  village: string | null;
  tehsil: string | null;
  district: string | null;
  state: string | null;
  area_value: number | null;
  area_unit: string | null;
  owner_name: string | null;
  registry_no: string | null;
  registry_date: string | null;
  custody: Custody;
  bank_name: string | null;
  pledged_for: string | null;
  custody_since: string | null;
  notes: string | null;
  archived: boolean;
  created_at: string;
  updated_at: string;
  /** How many papers are attached — the list shows it, and an empty
   *  one is the whole point of showing it. */
  doc_count: number;
};

export type LandDoc = {
  id: string;
  name: string;
  path: string;
  mime: string | null;
  size: number | null;
  doc_type: string | null;
  created_at: string;
  uploaded_by_name: string | null;
  /** A short-lived signed link. The bucket is private. */
  url: string | null;
};

export type CustodyMove = {
  id: string;
  to_custody: Custody;
  bank_name: string | null;
  pledged_for: string | null;
  moved_on: string;
  note: string | null;
  moved_by_name: string | null;
};

/** One line of land, as it reads on paper: "Kharkhoda · 12 bigha". */
export function whereLine(l: Land): string {
  return [l.village, l.tehsil, l.district].filter(Boolean).join(" · ");
}

export function areaLine(l: Land): string | null {
  if (l.area_value == null) return null;
  const n = Number(l.area_value);
  const shown = Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
  return `${shown} ${l.area_unit ?? ""}`.trim();
}
