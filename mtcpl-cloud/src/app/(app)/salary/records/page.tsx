/**
 * Records is gone (Daksh, Dec 2026: "we no longer need this page, in the
 * employee profile we will be able to see all"). Kept as a signpost for
 * anybody's bookmark.
 */

import { redirect } from "next/navigation";

export default function RecordsPage() {
  redirect("/salary");
}
