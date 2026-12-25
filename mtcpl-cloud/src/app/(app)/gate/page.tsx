// ──────────────────────────────────────────────────────────────────
// /gate — the gate register (mig 250)
//
// Daksh, Dec 2026: "on our factory gate there is challan verification
// kind of thing and they have a whatsapp group… in month end they sit
// and maintain the excel manually cause challans are so unorganized."
//
// The ask was a WhatsApp bot. A bot cannot read their group — Meta's
// Groups API caps at 8 participants, the business has to create the
// group, and it needs an Official Business Account. So this is the
// doorway instead: a chat-shaped page they add to the home screen,
// where the camera reads the challan and the register writes itself.
//
// requireAuth() takes no roles here. The gate is a per-person flag
// (profiles.can_man_gate), not a role, so the gate is canUseGate — see
// lib/gate-access. The redirect is the courtesy, not the control: the
// table carries RLS with no policies and every action checks again.
// ──────────────────────────────────────────────────────────────────

import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth } from "@/lib/auth";
import { canAuditGate, canUseGate } from "@/lib/gate-access";
import { GateClient } from "./gate-client";
import { loadFeed, loadPendingOut, loadToCheck } from "./_data";

export const dynamic = "force-dynamic";
/** The photo is read in after(), on this route's clock. */
export const maxDuration = 120;

export const metadata: Metadata = {
  title: "Gate register · MTCPL",
  // Its own manifest, so "add to home screen" from this page installs a
  // thing that opens straight into the gate with no browser chrome. It
  // is scoped to /gate on purpose: the rest of the app keeps the normal
  // browser, with its address bar and its back button.
  manifest: "/gate/manifest.webmanifest",
  appleWebApp: { capable: true, title: "MTCPL Gate", statusBarStyle: "default" },
};

export default async function GatePage() {
  const { profile } = await requireAuth();
  if (!canUseGate(profile)) redirect("/");

  const audit = canAuditGate(profile);
  const [feed, pending, toCheck] = await Promise.all([
    loadFeed(), audit ? loadPendingOut() : [], audit ? loadToCheck() : [],
  ]);

  return (
    <GateClient
      initial={feed.cards}
      initialMore={feed.more}
      pending={pending}
      toCheck={toCheck}
      canAudit={audit}
      myId={profile.id}
    />
  );
}
