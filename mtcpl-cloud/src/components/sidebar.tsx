"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AppRole } from "@/lib/types";
import { hasSidebarEntriesIn, navEntries, type NavEntry, type NavFlag, type NavItem, type NavDivider, type NavGroup } from "@/lib/nav-registry";
import { VEHICLES_ROLES } from "@/lib/vehicles-access";
import {
  DEPARTMENTS,
  allowedDepartmentsForRole,
  canSwitchDepartment,
  effectiveDepartment,
  type Department,
} from "@/lib/departments";
import { setActiveDepartmentAction } from "@/app/(app)/department-actions";
import { ThemeToggle } from "./theme-toggle";
// Mig 080 follow-on (Daksh) — shared sign-out flourish hook.
import { useSignOut } from "./sign-out-overlay";

// Mig 044 follow-on — per-department accent colour for the
// department switcher tiles in the sidebar. Each tile wears its
// accent as a top border (and on hover as a soft background wash),
// so the four rooms feel distinct at a glance.
const DEPT_ACCENTS: Record<Department, string> = {
  production: "#c9a14a",  // MTCPL gold — matches the brand
  finance:    "#5e8c4e",  // emerald — money
  invoicing:  "#7a8db8",  // slate-blue — paper / outgoing
  inventory:  "#c87850",  // copper — matches inventory module theme
  register:   "#8a6fb0",  // violet — the records / proof register (mig 102)
  maintenance:"#3f8f86",  // teal — machines / upkeep (mig 108–110)
  salary:     "#9c5f6e",  // rosewood — people + payroll (mig 189)
  vehicles:   "#4f6d9c",  // steel blue — fleet + road documents (mig 204)
};


/** Convert "#rrggbb" → "rgba(r,g,b,a)" so we can mix tile accents
 *  with the dark sidebar without committing to a separate CSS file.
 *  Falls back to the input string if it's not a 6-digit hex (lets
 *  rgba() / named colours pass through untouched). */
function hexToAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return hex;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Migration 036 note: each entry carries a `department`. Entries
// without an explicit tag default to 'production' below. The sidebar
// filters by (role) AND (department === activeDepartment) for users
// who can switch (developer + owner); for everyone else the role
// filter alone is sufficient since their role implicitly limits them.

function roleLabel(role: AppRole): string {
  const labels: Partial<Record<AppRole, string>> = {
    developer: "DEVELOPER",
    owner: "OWNER",
    team_head: "TEAM HEAD",
    carving_head: "CARVING HEAD",
    block_slab_entry: "BLOCK+SLAB ENTRY",
    slab_entry: "SLAB ENTRY",
    block_entry: "BLOCK ENTRY",
    cutting_operator: "CUTTING OPERATOR",
    dispatch: "DISPATCH",
    carving_assigner: "CARVING",
    vendor: "VENDOR",
    slab_transfer: "SLAB TRANSFER",
    biller: "BILLER",
    accountant: "ACCOUNTANT",
    // Mig 076 round 2 — Daksh renamed the display label from
    // CROSSCHECK to MANAGER. DB enum stays 'crosscheck' (same
    // display-only pattern accountant_star used before mig 061).
    crosscheck: "MANAGER",
    storekeeper: "STOREKEEPER",
    // Mig 058 — Daksh: "change to accountant with star — we have
    // 2 accountants and don't want to bias one as senior." Mig 061
    // followed up by renaming the DB enum to match
    // (`final_auditor` → `accountant_star`).
    accountant_star: "ACCOUNTANT ★",
    // Mig 060 — was "CNC EXPENSE ENTRY". Renamed to "EXPENSES
    // ENTRY" because the same role now handles BOTH cutter +
    // CNC expenses. Display label only; DB enum stays
    // `cnc_expense_entry`.
    cnc_expense_entry: "EXPENSES ENTRY",
    // Mig 076 — Rajesh's expanded role. Reads as a star above the
    // regular team head pill so the sidebar instantly signals the
    // extra Carving authority.
    senior_incharge: "SENIOR INCHARGE ★",
    // Mig 104 — Tender Manager (owns the Register department).
    tender_manager: "TENDER MANAGER",
  };
  return labels[role] ?? role.replace(/_/g, " ").toUpperCase();
}

export function Sidebar({
  role,
  displayName,
  themePreference,
  activeDepartment,
  canAssignCarving = false,
  canKeepToolStore = false,
  canManGate = false,
  cancelledSlabAlert = false,
  approvalCount = 0,
}: {
  role: AppRole;
  displayName?: string;
  themePreference?: "light" | "dark" | null;
  /** Daksh (Jul 2026) — number of invoices awaiting owner approval; shows as a
   *  badge on the Invoicing → Approval nav item. */
  approvalCount?: number;
  /** Daksh (Jun 2026) — TRUE when ≥1 cancelled slab is awaiting a
   *  replace / no-replace decision. Blinks the Temple View nav item so
   *  the decision can't be missed. */
  cancelledSlabAlert?: boolean;
  /** Migration 036 — the user's current active_department from
   *  profiles. For developer + owner this controls which entries are
   *  shown (filtered to one department at a time); for every other
   *  role this is effectively pinned by their role and the filter is
   *  a no-op. */
  activeDepartment?: Department | null;
  /** Migration 074 — when TRUE the user gets the entries marked
   *  `requiresFlag: "can_assign_carving"` in addition to whatever
   *  their role grants. Layout reads it from profile and passes
   *  through. */
  canAssignCarving?: boolean;
  /** Migration 234 — same idea for the CNC tool store, which belongs
   *  to three named people rather than to a role. */
  canKeepToolStore?: boolean;
  canManGate?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  // Mig 080 follow-on (Daksh) — shared sign-out flourish hook. Same
  // visual treatment as the topbar Sign out button (gold-pulsing
  // focal box → ✓ done → hard redirect to /login).
  const triggerSignOut = useSignOut();
  // Daksh (Mig 058 follow-on): dept-switch feedback is a thin gold
  // progress bar pinned to the very top of the viewport (the
  // earlier FinanceLoadingOverlay variant felt too heavy and was
  // removed). Independent of the existing NavigationProgress
  // component — that one only fires for <a> / <form> events;
  // ours fires from a plain button click. Stays visible until we
  // detect the activeDepartment prop has actually changed (server
  // action + router.refresh + RSC reconciliation all completed).
  // Safety net: 12s hard timeout so we never hang forever if
  // something goes wrong server-side.
  const [switching, setSwitching] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<Department | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const prevActiveDeptRef = useRef<Department | null>(activeDepartment ?? null);
  // Held in a ref so every exit path can cancel it. The old code only
  // cleared it on throw, so a successful switch left a 12s timer armed
  // that could blank the bar in the middle of the NEXT switch.
  const safetyRef = useRef<number | null>(null);
  const clearSafety = () => {
    if (safetyRef.current !== null) {
      window.clearTimeout(safetyRef.current);
      safetyRef.current = null;
    }
  };

  // Daksh May 2026 — hamburger / slide-in mobile sidebar. The mobile
  // viewport hides the static sidebar (`transform: translateX(-100%)`
  // in globals.css ≤900px) and renders a fixed hamburger button that
  // toggles `.sidebar-mobile-open` on the aside. A backdrop covers
  // the rest of the screen so tapping outside the panel closes it.
  // Auto-closes when the route changes (user navigated → panel
  // should go away on its own). Bottom-tab MobileNav is now removed
  // from layout.tsx — hamburger is the only mobile nav surface.
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => {
    // Close on every route change so a tap-link inside the sidebar
    // also dismisses the drawer.
    setMobileOpen(false);
  }, [pathname]);
  useEffect(() => {
    // Esc closes too.
    if (!mobileOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  // Detect activeDepartment prop change — fires once the new
  // sidebar HTML lands. Drop the overlay + bar at that moment.
  useEffect(() => {
    const incoming = activeDepartment ?? null;
    if (switching && prevActiveDeptRef.current !== incoming) {
      clearSafety();
      setSwitching(false);
      setSwitchingTo(null);
      setSwitchError(null);
    }
    prevActiveDeptRef.current = incoming;
  }, [activeDepartment, switching]);

  async function handleSwitchDepartment(dept: Department) {
    // Clicking the tile that is already in flight does nothing; clicking
    // a DIFFERENT one supersedes it. The old guard was `if (switching)
    // return`, and every tile was disabled while switching — so a switch
    // that stalled took the switcher down with it and the only way out
    // was to close the app. The escape hatch must never be the thing
    // that is broken.
    if (switching && switchingTo === dept) return;
    clearSafety();
    setSwitchError(null);
    setSwitching(true);
    setSwitchingTo(dept);

    // Safety net — if the prop never flips, say so rather than spin on.
    safetyRef.current = window.setTimeout(() => {
      safetyRef.current = null;
      setSwitching(false);
      setSwitchingTo(null);
      setSwitchError("That switch didn't go through. Tap the department again.");
    }, 8_000);

    try {
      const fd = new FormData();
      fd.set("department", dept);
      const res = await setActiveDepartmentAction(fd);
      if (!res.ok) {
        clearSafety();
        setSwitching(false);
        setSwitchingTo(null);
        setSwitchError(res.error);
        return;
      }
      // One navigation. This used to be redirect() inside the action
      // AND router.refresh() here, which fetched the destination twice.
      if (res.href === pathname) {
        // Already standing on the destination. push() to the URL you
        // are on is a no-op, so the activeDepartment prop never lands
        // and the safety net below fires "that switch didn't go
        // through" — on a switch that went through perfectly. refresh()
        // re-fetches the layout so the prop arrives. No double fetch:
        // this branch replaces the push, it does not follow it.
        router.refresh();
      } else {
        router.push(res.href);
      }
      // `switching` drops in the effect above, once the new
      // activeDepartment prop actually lands — so the bar covers the
      // whole visible transition rather than just the action's promise.
    } catch (err) {
      clearSafety();
      setSwitching(false);
      setSwitchingTo(null);
      setSwitchError("Couldn't switch department. Check the connection and try again.");
      console.error("[sidebar] dept switch failed", err);
    }
  }

  const switchable = canSwitchDepartment(role);
  // Mig 058 follow-on (Daksh) — switcher tiles are filtered to the
  // role's allowed list. ACCOUNTANT★ (final_auditor) sees only
  // Finance + Invoicing; dev/owner still see all 4.
  const allowedDepts = allowedDepartmentsForRole(role);

  const navFlags: Record<NavFlag, boolean> = {
    can_assign_carving: canAssignCarving,
    can_keep_tool_store: canKeepToolStore,
    can_man_gate: canManGate,
  };

  // ...and then to the departments that actually hold a row for THIS
  // person. Nov 2026: Scaffolding narrowed to the storekeeper, so an
  // owner without the tool-store flag had an Inventory tile over an
  // empty department. See hasSidebarEntriesIn.
  const visibleDeptTiles = DEPARTMENTS.filter(
    (d) => allowedDepts.includes(d.id) && hasSidebarEntriesIn(d.id, role, navFlags),
  );

  // Where the tiles say we are. A stored active_department can name a
  // department this person no longer has anything in — Naresh's row
  // still reads 'inventory' from before the narrowing — and left alone
  // that is a sidebar with no rows and no tile lit. Fall back to the
  // first room they do have.
  const storedDept = effectiveDepartment(role, activeDepartment ?? null);
  const currentDept =
    switchable && !visibleDeptTiles.some((d) => d.id === storedDept)
      ? visibleDeptTiles[0]?.id ?? storedDept
      : storedDept;

  // Step 1: role OR flag filter. Mig 074 — entries with a
  // `requiresFlag` ALSO match when the profile has that flag set,
  // even if the role isn't in the role list. Dividers + groups
  // stay role-only (groups self-filter via their children's
  // visibility anyway).
  let visibleEntries = navEntries.filter((entry) => {
    if (entry.roles.includes(role)) return true;
    if (entry.type === "item" || entry.type === undefined) {
      const item = entry as NavItem;
      if (item.requiresFlag && navFlags[item.requiresFlag]) return true;
    }
    return false;
  });

  // Step 2 (Migration 036): department filter for switchable roles.
  // Locked roles (everyone except dev/owner) keep the full role-filtered
  // set — their role already narrowed them to one department's worth
  // of entries.
  if (switchable) {
    visibleEntries = visibleEntries.filter(
      (entry) => (entry.department ?? "production") === currentDept,
    );
  }

  // ── Name-based overrides ───────────────────────────────────────────
  const upperName = (displayName ?? "").toUpperCase();
  const isNamedTrustedUser = upperName.includes("RAJESH") || upperName.includes("NARESH");
  if (isNamedTrustedUser && !visibleEntries.some((e) => e.type !== "divider" && e.type !== "group" && (e as NavItem).href === "/dashboard")) {
    const dashboardEntry = navEntries.find(
      (e) => e.type !== "divider" && e.type !== "group" && (e as NavItem).href === "/dashboard",
    );
    if (dashboardEntry) {
      visibleEntries = [dashboardEntry, ...visibleEntries];
    }
  }

  // Finance Analysis is the owner's whole-department money view. Its
  // role list is ["developer","owner"], but there are THREE owner
  // accounts (NARESH, NIKHIL, VINAY) — so a plain role filter put the
  // link in Nikhil's and Vinay's menus too. The page itself already
  // bounces them (it re-checks the name server-side), but Daksh asked
  // for it to not even appear. Strip it here for any owner who isn't
  // Naresh; the developer keeps it.
  if (role !== "developer" && !upperName.includes("NARESH")) {
    visibleEntries = visibleEntries.filter(
      (e) =>
        e.type === "divider" ||
        e.type === "group" ||
        (e as NavItem).href !== "/accounts/analysis",
    );
  }

  function isActive(href: string) {
    if (href === "/dashboard") return pathname === "/dashboard";
    // /slabs/view (Plan Generator) owns /slabs/view and /planning
    if (href === "/slabs/view")
      return pathname.startsWith("/slabs/view") || pathname.startsWith("/planning");
    // /slabs only matches the slabs list page itself, not sub-pages with their own nav items
    if (href === "/slabs") return pathname === "/slabs";
    // /slabs/ready owns the main Ready Sizes page; /slabs/ready/for-carving
    // is its sibling sidebar entry. The match needs to be precise so
    // both don't light up at once when the user is on either page.
    if (href === "/slabs/ready") {
      return (
        pathname === "/slabs/ready" ||
        (pathname.startsWith("/slabs/ready/") && !pathname.startsWith("/slabs/ready/for-carving"))
      );
    }
    if (href === "/slabs/ready/for-carving") return pathname.startsWith("/slabs/ready/for-carving");
    // /carving owns the Carving Jobs nav. /carving/floor + /carving/[id]
    // are sub-routes that should NOT light up the parent (Floor View
    // gets its own pill, detail pages don't need either lit).
    if (href === "/carving") return pathname === "/carving";
    if (href === "/carving/plan") return pathname.startsWith("/carving/plan"); // mig 215
    if (href === "/carving/floor") return pathname.startsWith("/carving/floor");
    if (href === "/carving/reports") return pathname.startsWith("/carving/reports");
    if (href === "/carving/transfer") return pathname.startsWith("/carving/transfer");
    // Mig 054 — /carving/expenses lit only when actually on that page.
    if (href === "/carving/expenses") return pathname.startsWith("/carving/expenses");
    // Mig 060 — /cutting/expenses lit only on that page; /cutting
    // sibling matches only the cutting jobs root (not the expenses
    // sub-route), so the two entries stay disambiguated.
    if (href === "/cutting/expenses") return pathname.startsWith("/cutting/expenses");
    if (href === "/cutting") return pathname === "/cutting" || (pathname.startsWith("/cutting/") && !pathname.startsWith("/cutting/expenses"));
    // Mig 060 — Various Costing report tree lights when on landing
    // or any of its sub-routes (CNC / Cutter).
    if (href === "/reports/various-costing") return pathname.startsWith("/reports/various-costing");
    // /accounts is the Due Bills landing — exact match only so it
    // doesn't light up while the user is on any /accounts/* sub-route
    // (e.g. /accounts/bills, /accounts/payments, etc.). Otherwise the
    // sidebar shows three menu items highlighted at once for any
    // accounts page, which is what Daksh flagged.
    if (href === "/accounts") return pathname === "/accounts";
    // Mig 058 — /invoicing is the dashboard; /invoicing/parties,
    // /invoicing/challans, /invoicing/invoices are siblings. Exact
    // match keeps the dashboard chip from lighting up alongside
    // whichever sub-route the user is on.
    if (href === "/invoicing") return pathname === "/invoicing";
    if (href === "/invoicing/invoices")
      return pathname === "/invoicing/invoices" || pathname.startsWith("/invoicing/invoices/");
    if (href === "/invoicing/challans")
      return pathname === "/invoicing/challans" || pathname.startsWith("/invoicing/challans/");
    if (href === "/invoicing/parties")
      return pathname === "/invoicing/parties" || pathname.startsWith("/invoicing/parties/");
    // Vehicles: /vehicles is the Overview landing; /vehicles/commercial and
    // /vehicles/personal are siblings. Without an exact match the fallback
    // below lights Overview up on every vehicles sub-page too (Daksh flagged).
    if (href === "/vehicles") return pathname === "/vehicles";
    return pathname === href || pathname.startsWith(href + "/");
  }

  return (
    <>
      {/* Hamburger trigger — visible only on mobile via the
          .hamburger-btn @media block in globals.css. Sits fixed
          top-left over the page content. */}
      <button
        type="button"
        className="hamburger-btn"
        onClick={() => setMobileOpen((v) => !v)}
        aria-label="Open menu"
        aria-expanded={mobileOpen}
      >
        {mobileOpen ? "✕" : "☰"}
      </button>
      {/* Backdrop — only rendered when the drawer is open. Tap it to
          close. The .sidebar-backdrop @media block already styles
          it as a fullscreen dim overlay. */}
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}
    <aside className={`sidebar${mobileOpen ? " sidebar-mobile-open" : ""}`}>
      {/* Brand */}
      <div className="sidebar-brand">
        <img
          src="/logo-light.png"
          alt="MTCPL"
          className="sidebar-logo"
          onError={(e) => {
            const el = e.currentTarget as HTMLImageElement;
            el.style.display = "none";
            const fb = el.nextElementSibling as HTMLElement | null;
            if (fb) fb.style.display = "block";
          }}
        />
        <span className="sidebar-logo-fallback" style={{ display: "none" }}>
          MTCPL
        </span>
      </div>

      {/* Department switcher (Migration 036; refreshed in Mig 044
          follow-on per Daksh — original tiles read odd against the
          dark sidebar, plain text floating on white).
          Redesign:
            • Container blends with the sidebar (dark inset panel
              with a subtle gold inner ring) instead of the bright
              white surface card.
            • Each tile is a stacked icon-over-label target with a
              per-department accent colour so the four feel like
              distinct rooms, not four button-shaped strings.
            • Active tile carries the gold gradient + a small
              indicator pip; inactive tiles wear their department's
              accent at low opacity on a dark base.
          Sits above the user block so the active department is
          the first thing the eye lands on when scanning. */}
      {switchable && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            padding: "12px 14px 8px",
          }}
        >
          <span
            style={{
              fontSize: 9,
              fontWeight: 800,
              color: "rgba(255,255,255,0.55)",
              textTransform: "uppercase",
              letterSpacing: "0.14em",
              paddingLeft: 2,
            }}
          >
            Department
          </span>
          <div
            style={{
              display: "grid",
              // minmax(0, …), not 1fr: a plain 1fr column will not go
              // narrower than its longest word, so MAINTENANCE pushed
              // the right-hand tiles out through the border.
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 6,
              background:
                "linear-gradient(180deg, rgba(0,0,0,0.32) 0%, rgba(0,0,0,0.18) 100%)",
              border: "1px solid rgba(201, 161, 74, 0.18)",
              borderRadius: 10,
              padding: 6,
              boxShadow: "inset 0 1px 2px rgba(0,0,0,0.28)",
            }}
          >
            {visibleDeptTiles.map((d) => {
              const isActive = d.id === currentDept;
              const accent = DEPT_ACCENTS[d.id] ?? DEPT_ACCENTS.production;

              // Active tile — solid gold gradient + indicator pip.
              if (isActive) {
                return (
                  <span
                    key={d.id}
                    title={d.tooltip}
                    style={{
                      position: "relative",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                      padding: "10px 4px 8px",
                      borderRadius: 7,
                      background:
                        "linear-gradient(135deg, #d4b056 0%, #c9a14a 55%, #a4823a 100%)",
                      color: "#fff",
                      cursor: "default",
                      boxShadow:
                        "0 2px 0 rgba(0,0,0,0.28), 0 0 0 1px rgba(255,255,255,0.18) inset",
                      letterSpacing: "0.02em",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        top: 5,
                        right: 6,
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: "#fff",
                        boxShadow: "0 0 0 2px rgba(255,255,255,0.35)",
                      }}
                    />
                    <span style={{ fontSize: 18, lineHeight: 1 }}>{d.icon}</span>
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 800,
                        textTransform: "uppercase",
                        letterSpacing: "0.03em",
                      }}
                    >
                      {d.label}
                    </span>
                  </span>
                );
              }

              // Inactive tile — dark base with the dept accent
              // creeping in via a top border + hover background tint.
              return (
                <div key={d.id} style={{ margin: 0 }}>
                  <button
                    type="button"
                    onClick={() => handleSwitchDepartment(d.id)}
                    title={d.tooltip}
                    disabled={switching && switchingTo === d.id}
                    style={{
                      width: "100%",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                      padding: "10px 4px 8px",
                      borderRadius: 7,
                      background:
                        "linear-gradient(180deg, rgba(255,255,255,0.04) 0%, rgba(0,0,0,0.08) 100%)",
                      color: "rgba(255,255,255,0.78)",
                      border: `1px solid rgba(255,255,255,0.08)`,
                      borderTop: `2px solid ${accent}`,
                      // Only the tile being switched TO looks busy. The
                      // others stay live so a stalled switch can be
                      // escaped by picking a different department.
                      cursor: switchingTo === d.id ? "wait" : "pointer",
                      opacity: switching ? (switchingTo === d.id ? 0.55 : 0.8) : 1,
                      transition:
                        "background 0.12s ease, color 0.12s ease, transform 0.12s ease",
                    }}
                    onMouseEnter={(e) => {
                      if (switching) return;
                      e.currentTarget.style.background = `linear-gradient(180deg, ${hexToAlpha(accent, 0.18)} 0%, ${hexToAlpha(accent, 0.06)} 100%)`;
                      e.currentTarget.style.color = "#fff";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background =
                        "linear-gradient(180deg, rgba(255,255,255,0.04) 0%, rgba(0,0,0,0.08) 100%)";
                      e.currentTarget.style.color = "rgba(255,255,255,0.78)";
                    }}
                  >
                    <span style={{ fontSize: 18, lineHeight: 1 }}>{d.icon}</span>
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        textTransform: "uppercase",
                        letterSpacing: "0.03em",
                      }}
                    >
                      {d.label}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Daksh — dept-switch feedback. The FinanceLoadingOverlay
          variant felt too heavy; keep only the thin top progress
          bar. It stays visible until the activeDepartment prop
          actually flips (server action → router.refresh → RSC
          reconciled), so the bar covers the full visible-transition
          window — no flash. */}
      {switchable && switching && (
        <DeptSwitchTopBar targetDept={switchingTo} />
      )}

      {/* A switch that fails now says so, instead of leaving a spinner
          running and the sidebar quietly insisting you never moved. */}
      {switchable && switchError && (
        <div
          role="alert"
          style={{
            margin: "6px 10px 0",
            padding: "8px 10px",
            borderRadius: 8,
            fontSize: 11,
            lineHeight: 1.45,
            fontWeight: 600,
            color: "#fecaca",
            background: "rgba(220,38,38,0.16)",
            border: "1px solid rgba(248,113,113,0.5)",
          }}
        >
          {switchError}
        </div>
      )}

      {/* User */}
      <div className="sidebar-user">
        <div className="sidebar-user-name">{displayName || "MTCPL User"}</div>
        <div
          className="sidebar-user-role"
          style={
            role === "team_head"
              ? { color: "#7eaadc", fontWeight: 700 }
              : role === "senior_incharge"
              ? // Mig 076 — emerald + extra weight to stand out from
                // TEAM HEAD's light blue. Rajesh-tier badge.
                { color: "#34d399", fontWeight: 800, letterSpacing: "0.04em" }
              : undefined
          }
        >
          {roleLabel(role)}
        </div>
      </div>

      {/* Navigation */}
      <nav className="sidebar-nav">
        {visibleEntries.map((entry, i) => {
          if (entry.type === "divider") {
            return (
              <div key={`divider-${i}`} className="nav-divider">
                {entry.label && (
                  <span className="nav-divider-label">{entry.label}</span>
                )}
              </div>
            );
          }

          // Mig 054 follow-on — collapsible group rendering.
          if (entry.type === "group") {
            const visibleChildren = entry.children.filter((c) =>
              c.roles.includes(role),
            );
            if (visibleChildren.length === 0) return null;
            // Single child → render as flat item (no group chrome).
            if (visibleChildren.length === 1) {
              const item = visibleChildren[0];
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`nav-link${active ? " nav-link-active" : ""}`}
                >
                  <span className="nav-icon">{item.icon}</span>
                  {item.label}
                  {active && <span className="nav-active-dot" />}
                </Link>
              );
            }
            return (
              <CollapsibleNavGroup
                key={`group-${i}`}
                label={entry.label}
                icon={entry.icon}
                items={visibleChildren}
                isActive={isActive}
              />
            );
          }

          const item = entry as NavItem;
          const active = isActive(item.href);
          // Daksh — blink Temple View while a cancelled slab needs a decision.
          const alertBlink = item.href === "/temples" && cancelledSlabAlert;
          // Count of invoices waiting on owner approval.
          const showApproval = item.href === "/invoicing/approval" && approvalCount > 0;

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`nav-link${active ? " nav-link-active" : ""}${alertBlink ? " nav-link-alert" : ""}`}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.label}
              {showApproval && (
                <span title={`${approvalCount} invoice${approvalCount === 1 ? "" : "s"} awaiting owner approval`} style={{ marginLeft: "auto", fontSize: 11, fontWeight: 800, color: "#fff", background: "#dc2626", borderRadius: 999, minWidth: 18, height: 18, padding: "0 6px", display: "inline-flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>{approvalCount}</span>
              )}
              {alertBlink && <span className="nav-alert-dot" title="A cancelled slab needs a decision">🚫</span>}
              {active && <span className="nav-active-dot" />}
            </Link>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="sidebar-footer">
        <ThemeToggle initialFromDB={themePreference ?? null} />
        {/* Mig 080 follow-on — was a form POST to /api/auth/signout
            (no such route existed, so it silently failed). Now uses
            the shared useSignOut() hook for the gold-pulse flourish
            + reliable client-side supabase.auth.signOut() call. */}
        <button
          className="logout-btn"
          type="button"
          onClick={triggerSignOut}
        >
          Sign out
        </button>
      </div>
    </aside>
    </>
  );
}

/** Mig 054 follow-on — collapsible sidebar group.
 *
 *  Renders a "More" row that expands on click (or hover) to reveal
 *  N child links. Behaviour:
 *    • Auto-expands on mount if any child's href matches the
 *      current pathname (so the user lands on a sub-page → sees
 *      where they are without clicking).
 *    • Click the header → toggles open/closed.
 *    • Hover the row → also opens (mouse-leave doesn't auto-close
 *      so users don't lose their place mid-click).
 *    • Active child still renders the gold active-dot, same as
 *      flat items, so the user knows which sub-page they're on.
 */
function CollapsibleNavGroup({
  label,
  icon,
  items,
  isActive,
}: {
  label: string;
  icon: string;
  items: NavItem[];
  isActive: (href: string) => boolean;
}) {
  const containsActive = items.some((it) => isActive(it.href));
  const [open, setOpen] = useState(containsActive);

  // If the pathname changes to one of our children, auto-open.
  useEffect(() => {
    if (containsActive) setOpen(true);
  }, [containsActive]);

  return (
    <div
      onMouseEnter={() => setOpen(true)}
      style={{ display: "flex", flexDirection: "column" }}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`nav-link${containsActive ? " nav-link-active" : ""}`}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          background: "transparent",
          border: "none",
          cursor: "pointer",
          textAlign: "left",
          width: "100%",
          // Match the rest of the nav-link rows. The .nav-link class
          // handles padding / color; we just add a tiny chevron on
          // the right + a small badge with child count.
        }}
      >
        <span className="nav-icon">{icon}</span>
        <span style={{ flex: 1 }}>{label}</span>
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            padding: "1px 7px",
            borderRadius: 999,
            background: "rgba(0,0,0,0.08)",
            color: "var(--muted)",
            fontFamily: "ui-monospace, monospace",
          }}
        >
          {items.length}
        </span>
        <span
          aria-hidden
          style={{
            fontSize: 10,
            color: "var(--muted)",
            transition: "transform 0.18s ease",
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
            display: "inline-block",
          }}
        >
          ▾
        </span>
      </button>
      {open && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            paddingLeft: 14,
            marginTop: 2,
            marginBottom: 4,
            borderLeft: "1px dashed var(--border)",
            marginLeft: 18,
          }}
        >
          {items.map((it) => {
            const active = isActive(it.href);
            return (
              <Link
                key={it.href}
                href={it.href}
                className={`nav-link${active ? " nav-link-active" : ""}`}
                style={{ fontSize: 13 }}
              >
                <span className="nav-icon">{it.icon}</span>
                {it.label}
                {active && <span className="nav-active-dot" />}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Mig 058 follow-on — top-of-viewport progress bar shown during
 *  the department switch. Matches the visual language of
 *  NavigationProgress (gold gradient + glow). Lives at z-index
 *  10000 so it sits above app chrome.
 *
 *  Daksh May 2026 round 2 — added a centered full-screen overlay
 *  alongside the thin bar. Dad's complaint: he'd click a
 *  department, the URL bar showed it was loading, but nothing
 *  visible happened on the page for a few seconds — felt frozen.
 *  The 5-px gold bar at the top was too subtle. The new overlay
 *  blocks the rest of the page behind a soft backdrop with the
 *  MTCPL logo + a gold spinning ring + "Switching to X…" text so
 *  the loading state is unmistakable. Both layers render
 *  together — the bar still gives the "progress is happening at
 *  the top edge" cue, the overlay is the focal centerpiece. */
function DeptSwitchTopBar({ targetDept }: { targetDept: Department | null }) {
  const meta = targetDept
    ? DEPARTMENTS.find((d) => d.id === targetDept)
    : null;
  return (
    <>
      <style>{`
        @keyframes mtcpl-deptbar-progress {
          0%   { transform: translateX(-100%); }
          55%  { transform: translateX(40%); }
          100% { transform: translateX(220%); }
        }
        @keyframes mtcpl-deptbar-glow {
          0%, 100% { opacity: 0.9; }
          50%      { opacity: 1; }
        }
        @keyframes mtcpl-dept-overlay-in {
          from { opacity: 0; }
          to   { opacity: 1; }
        }
        @keyframes mtcpl-dept-logo-breath {
          0%, 100% { transform: scale(1); }
          50%      { transform: scale(1.06); }
        }
        @keyframes mtcpl-dept-ring-spin {
          to { transform: rotate(360deg); }
        }
        @keyframes mtcpl-dept-dots {
          0%, 20%   { content: ""; }
          40%       { content: "."; }
          60%       { content: ".."; }
          80%, 100% { content: "..."; }
        }
      `}</style>

      {/* Thin top bar — same as before */}
      <div
        role="progressbar"
        aria-label="Switching department"
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          height: 5,
          background: "rgba(201, 161, 74, 0.18)",
          zIndex: 10001,
          overflow: "hidden",
          pointerEvents: "none",
          animation: "mtcpl-deptbar-glow 1.8s ease-in-out infinite",
          boxShadow: "0 0 14px rgba(201, 161, 74, 0.55)",
        }}
      >
        <div
          style={{
            height: "100%",
            width: "45%",
            background:
              "linear-gradient(90deg, rgba(201,161,74,0) 0%, #d4ad58 25%, #c9a14a 50%, #a4823a 75%, rgba(164,130,58,0) 100%)",
            animation: "mtcpl-deptbar-progress 1.1s ease-in-out infinite",
            boxShadow:
              "0 0 18px rgba(201, 161, 74, 0.95), 0 1px 4px rgba(164,130,58,0.6)",
          }}
        />
      </div>

      {/* Full-screen centered overlay — logo + spinning gold ring
          + "Switching to X…" text. Blocks pointer events so dad
          can't double-click another department mid-switch. */}
      <div
        aria-live="polite"
        aria-label={meta ? `Switching to ${meta.label}` : "Switching department"}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 10000,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 28,
          background: "rgba(15, 23, 42, 0.55)",
          backdropFilter: "blur(8px) saturate(140%)",
          WebkitBackdropFilter: "blur(8px) saturate(140%)",
          animation: "mtcpl-dept-overlay-in 0.18s ease-out both",
        }}
      >
        {/* Logo + spinning ring stack. The ring rotates outside
            the logo; the logo itself breathes (subtle scale
            pulse) so the user knows the page is alive. */}
        <div
          style={{
            position: "relative",
            width: 132,
            height: 132,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {/* Outer gold ring (1 segment missing → looks like a
              spinner). 1.2 s rotation. */}
          <span
            aria-hidden
            style={{
              position: "absolute",
              inset: 0,
              border: "4px solid rgba(201, 161, 74, 0.18)",
              borderTopColor: "#c9a14a",
              borderRightColor: "rgba(201, 161, 74, 0.55)",
              borderRadius: "50%",
              animation: "mtcpl-dept-ring-spin 1.2s linear infinite",
              boxShadow: "0 0 24px rgba(201, 161, 74, 0.35)",
            }}
          />
          {/* Soft glow circle behind the logo */}
          <span
            aria-hidden
            style={{
              position: "absolute",
              inset: 14,
              borderRadius: "50%",
              background:
                "radial-gradient(circle at 50% 50%, rgba(201,161,74,0.16) 0%, transparent 65%)",
              filter: "blur(4px)",
            }}
          />
          {/* The logo itself. /logo-dark.png is the gold mark on
              dark-overlay-friendly stock. Filter brightness/invert
              brings it bright so it reads against the slate
              backdrop. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-dark.png"
            alt="MTCPL"
            style={{
              width: 72,
              height: "auto",
              position: "relative",
              zIndex: 1,
              filter:
                "brightness(0) invert(1) drop-shadow(0 2px 8px rgba(0,0,0,0.45))",
              animation: "mtcpl-dept-logo-breath 2.2s ease-in-out infinite",
            }}
          />
        </div>

        {/* "Switching to {label}…" — big enough to read at a
            glance, gold accent on the dept name. */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 6,
            color: "#fff",
            textAlign: "center",
            textShadow: "0 1px 4px rgba(0,0,0,0.45)",
          }}
        >
          <div
            style={{
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              color: "rgba(255,255,255,0.65)",
            }}
          >
            Switching to
          </div>
          <div
            style={{
              fontSize: 22,
              fontWeight: 800,
              letterSpacing: "-0.01em",
              color: "#fde68a", // soft gold so it reads as accented
              display: "inline-flex",
              alignItems: "baseline",
              gap: 8,
            }}
          >
            {meta ? (
              <>
                <span aria-hidden style={{ fontSize: 22 }}>
                  {meta.icon}
                </span>
                {meta.label}
                <span
                  aria-hidden
                  style={{
                    display: "inline-block",
                    width: "1.4ch",
                    textAlign: "left",
                  }}
                >
                  {/* animated dots after the label */}
                  <span
                    style={{
                      display: "inline-block",
                      animation: "mtcpl-dept-dots 1.2s steps(1, end) infinite",
                    }}
                  >
                    …
                  </span>
                </span>
              </>
            ) : (
              <>Department…</>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
