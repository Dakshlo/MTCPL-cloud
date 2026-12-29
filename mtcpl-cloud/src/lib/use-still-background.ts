"use client";

import { useLayoutEffect } from "react";

/**
 * The page behind a popup stays exactly where it is while the popup is open.
 *
 * The scrollbar's space is kept, or the page would jump sideways by its
 * width on every Windows PC the moment a box opens. Counted, because one
 * popup can open another and the first to close must not free the page.
 */
let open = 0;
let free: (() => void) | null = null;

export function useStillBackground() {
  useLayoutEffect(() => {
    if (open++ === 0) {
      const el = document.documentElement;
      const was = { overflow: el.style.overflow, pad: el.style.paddingRight };
      const bar = window.innerWidth - el.clientWidth;
      if (bar > 0) el.style.paddingRight = `${bar}px`;
      el.style.overflow = "hidden";
      free = () => { el.style.overflow = was.overflow; el.style.paddingRight = was.pad; };
    }
    return () => { if (--open === 0) { free?.(); free = null; } };
  }, []);
}

/** The same, for a popup written inline inside a bigger component. */
export function StillBackground() { useStillBackground(); return null; }
