"use client";

/**
 * Saving something on the Cash Employees pages.
 *
 * The action answers with the words to show and, in the same answer, with the
 * screen brought up to date. So nothing is loaded twice and nobody is thrown
 * back to the top of a list. What was refused stays in red until it is closed;
 * the rest is the pill at the foot of the screen that the whole app has, which
 * reads ?toast= from the address and takes it out again.
 */

import { useState, useTransition } from "react";
import { isRefusal } from "@/lib/toast-tone";
import { Refusal } from "../../salary/_ui/salary-parts";

export type Answering = (fd: FormData) => Promise<{ toast: string }>;

export function useAnswer(toast: string | undefined) {
  const [going, start] = useTransition();
  const [label, setLabel] = useState("");
  const [said, setSaid] = useState({ toast, n: 0 });

  const act = (doing: string, action: Answering, fields: Record<string, string> | FormData, also: Record<string, string> = {}) => {
    const fd = fields instanceof FormData ? fields : new FormData();
    for (const [k, v] of Object.entries(fields instanceof FormData ? also : { ...fields, ...also })) fd.set(k, v);
    setLabel(doing);
    start(async () => {
      let words = "Not known if it was saved: the connection broke. Reload the page and look before trying again";
      try {
        const r = await action(fd);
        // Nothing comes back when the action sent the browser elsewhere.
        if (!r) return;
        words = r.toast;
      } catch (e) {
        // Next's own signal that the page is being left. Not ours to catch.
        if (e && typeof e === "object" && "digest" in e && String(e.digest).startsWith("NEXT_")) throw e;
      }
      if (!words) return;
      if (isRefusal(words)) setSaid((s) => ({ toast: words, n: s.n + 1 }));
      else {
        const url = new URL(window.location.href);
        url.searchParams.set("toast", words);
        window.history.replaceState(null, "", url);
      }
    });
  };
  return { act, busy: going ? label : "", refused: <Refusal key={said.n} toast={said.toast} /> };
}
