// Land → the board (mig 247). Owner / developer / accountant★.
//
// Server render, client filter. The register is tens of rows; sending
// them all and filtering in the browser makes the three custody pills
// instant, which is the whole feel of the screen.

import { requireAuth } from "@/lib/auth";
import { LAND_ROLES } from "@/lib/land-access";
import { loadLand } from "./_data";
import { LandClient } from "./land-client";
import { LandStyles } from "./land-styles";

export const dynamic = "force-dynamic";

export default async function LandPage() {
  await requireAuth(LAND_ROLES);
  const land = await loadLand();

  return (
    <section className="page-fluid ld-page allow-portrait">
      <LandStyles />
      <LandClient land={land} />
    </section>
  );
}
