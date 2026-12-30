/**
 * The names a blank unit and a blank designation go by, and the designation
 * chip. The chip's colour comes from designationColor(), which the
 * PF-register Excel also uses, so screen and file match.
 */

import type React from "react";
import { designationColor } from "@/lib/salary-designation-color";

/** The label a blank designation is grouped under — MUST match the export
 *  route's literal so screen and sheet never drift. */
export const NO_DESIG = "(No designation)";
/** Same, for a blank organization / site. */
export const NO_ORG = "(No organization)";

/** A designation pill in its own stable colour (matches the Excel register). */
export function DesigChip({ name, size = "md" }: { name: string | null | undefined; size?: "sm" | "md" }) {
  const dc = designationColor(name);
  const label = (name ?? "").trim() || "No designation";
  const pad = size === "sm" ? "1px 7px" : "2px 9px";
  const fs = size === "sm" ? 10 : 11;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: pad, borderRadius: 999, background: dc.bg, color: dc.fg, fontSize: fs, fontWeight: 800, whiteSpace: "nowrap", letterSpacing: "0.01em" }}>
      <span aria-hidden style={{ width: 6, height: 6, borderRadius: 999, background: dc.fg, flexShrink: 0 }} />
      {label}
    </span>
  );
}
