"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { coversMenu } from "@/lib/covers-menu";

/**
 * The counts beside the menu are not read while a page covers the menu (see
 * the layout). Coming back out, they are old or missing, so the screen is
 * read once more, behind what is already showing.
 */
export function MenuCatchUp() {
  const path = usePathname();
  const router = useRouter();
  const wasCovered = useRef(coversMenu(path));
  useEffect(() => {
    const covered = coversMenu(path);
    if (wasCovered.current && !covered) router.refresh();
    wasCovered.current = covered;
  }, [path, router]);
  return null;
}
