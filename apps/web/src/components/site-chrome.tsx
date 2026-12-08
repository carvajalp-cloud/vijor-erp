"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * The 2027 home page brings its own header, footer and WhatsApp buttons; every other page keeps the shared ones.
 * Rendered on the server too (usePathname works during SSR), so nothing flashes.
 */
export function NotOnHome({ children }: { children: ReactNode }) {
  return usePathname() === "/" ? null : <>{children}</>;
}
