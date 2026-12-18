// ──────────────────────────────────────────────────────────────────
// /api/notes-reminders/run — the morning sweep for notepad reminders.
//
//   • GET  — Vercel Cron (vercel.json, every 15 minutes).
//            Quarter-hourly because a reminder can now carry a clock
//            time; a date with no time still lands at 08:00 IST.
//            Verified with Authorization: Bearer ${CRON_SECRET}, the
//            same scheme as the other crons here.
//   • POST — owner/developer manual trigger, for testing the flow
//            without waiting for tomorrow morning.
//
// It reads private notebooks, so it never returns their CONTENTS —
// only counts. The sweep sends each person their own pages and
// nobody else's; see lib/wa-note-reminder.
// ──────────────────────────────────────────────────────────────────

import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth";
import { sweepNoteReminders } from "@/lib/wa-note-reminder";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isCron(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  if (!isCron(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized — cron only." }, { status: 401 });
  }
  return NextResponse.json({ ok: true, ...(await sweepNoteReminders()) });
}

export async function POST() {
  try {
    const { profile } = await requireAuth();
    if (profile.role !== "owner" && profile.role !== "developer") {
      return NextResponse.json({ ok: false, error: "Owner / developer only." }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  }
  return NextResponse.json({ ok: true, ...(await sweepNoteReminders()) });
}
