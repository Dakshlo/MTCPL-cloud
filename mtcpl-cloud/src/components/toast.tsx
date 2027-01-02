"use client";

import { useEffect, useRef, useState, Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { isRefusal } from "@/lib/toast-tone";

function ToastInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [message, setMessage] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const msg = searchParams.get("toast");
    if (!msg) return;

    setMessage(decodeURIComponent(msg));
    setVisible(true);

    const params = new URLSearchParams(searchParams.toString());
    params.delete("toast");
    const clean = pathname + (params.toString() ? `?${params}` : "");
    // router.replace builds the whole page a second time, only to take a word
    // out of the address, and this pill waits for it. The Employees screens
    // read ?toast= for refusals alone, so there the rest is just taken out.
    // The cash ones keep their refusals themselves.
    if (/^\/x3k9q27z\/employees/.test(pathname) || (/^\/salary/.test(pathname) && !isRefusal(msg))) window.history.replaceState(null, "", clean);
    else router.replace(clean, { scroll: false });

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setVisible(false), 3000);
  }, [searchParams, pathname, router]);

  if (!message) return null;

  return (
    <div className={`toast-notification ${visible ? "toast-visible" : "toast-hidden"}`}>
      <span className="toast-icon" style={isRefusal(message) ? { background: "#dc2626", color: "#fff" } : undefined}>{isRefusal(message) ? "!" : "✓"}</span>
      {message}
    </div>
  );
}

export function Toast() {
  return (
    <Suspense fallback={null}>
      <ToastInner />
    </Suspense>
  );
}
