// Land → one piece of land (mig 247).
//
// The facts on the left, the papers on the right, and the custody
// strip across the top — which is what anyone actually came here for.

import { notFound } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { LAND_ROLES } from "@/lib/land-access";
import { loadOneLand } from "../_data";
import { LandStyles } from "../land-styles";
import { LandDetailClient } from "./land-detail-client";

export const dynamic = "force-dynamic";

export default async function OneLandPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAuth(LAND_ROLES);
  const { id } = await params;
  const found = await loadOneLand(id);
  if (!found) notFound();

  return (
    <section className="page-fluid ld-page allow-portrait">
      <LandStyles />
      <LandDetailClient land={found.land} docs={found.docs} moves={found.moves} />
    </section>
  );
}
