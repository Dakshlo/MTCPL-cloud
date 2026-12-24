// The gate's own web app manifest (mig 250).
//
// Daksh asked for a home-screen shortcut the gate man opens "like
// WhatsApp". A plain bookmark opens in the browser with an address bar
// and a tab strip eating the top of a small phone; a manifest with
// display: standalone makes the same icon open a chrome-less window
// straight into /gate.
//
// Scoped to /gate deliberately rather than added to the root layout —
// a standalone shell over the WHOLE ERP would take the browser's back
// button away from thirty people who rely on it.
//
// Served without an auth check: a manifest holds no data. The page it
// points at is gated as it always was, so an installed icon in the
// wrong hands opens a login screen.

import { NextResponse } from "next/server";

export const dynamic = "force-static";

export function GET() {
  return NextResponse.json(
    {
      name: "MTCPL Gate register",
      short_name: "MTCPL Gate",
      description: "Record every challan in and out of the factory gate.",
      start_url: "/gate",
      scope: "/gate",
      display: "standalone",
      orientation: "portrait",
      background_color: "#ffffff",
      theme_color: "#8a6a2f",
      icons: [
        { src: "/icon.png", sizes: "any", type: "image/png", purpose: "any" },
        { src: "/apple-icon.png", sizes: "any", type: "image/png", purpose: "any" },
      ],
    },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
}
