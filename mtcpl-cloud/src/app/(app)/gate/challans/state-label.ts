import type { ChallanState } from "@/lib/gate";

export const STATE_LABEL: Record<ChallanState, string> = {
  ready: "Not left yet",
  out: "Outside",
  check: "Count the items",
  done: "Finished",
  cancelled: "Cancelled",
};
