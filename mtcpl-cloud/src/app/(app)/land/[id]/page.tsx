// Land → one piece of land (mig 247).
//
// The facts on the left, the papers on the right, and the custody
// strip across the top — which is what anyone actually came here for.

import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { LAND_ROLES } from "@/lib/land-access";
import { isLandUnlocked } from "@/lib/land-lock";
import { loadOneLand } from "../_data";
import { LandStyles } from "../land-styles";
import { LandDetailClient } from "./land-detail-client";

export const dynamic = "force-dynamic";

export default async function OneLandPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireAuth(LAND_ROLES);
  const { id } = await params;

  // The lock. While it is shut loadOneLand mints no signed links, so
  // the papers reach the browser as names and nothing more — there is
  // no file in the page for a locked screen to be hiding.
  const unlocked = await isLandUnlocked(profile.id);

  const found = await loadOneLand(id, unlocked);
  if (!found) notFound();

  return (
    <section className="page-fluid ld-page allow-portrait">
      <LandStyles />
      <LandDetailClient land={found.land} docs={found.docs} moves={found.moves} unlocked={unlocked} />
    </section>
  );
}
