"use client";

import { usePathname } from "next/navigation";
import type { CSSProperties, ReactNode } from "react";

import { HOME_COLOR, type ModuleDef, colorOf } from "@/lib/modules";

const isActive = (pathname: string, href: string): boolean => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

/** Sets `--accent` to the colour of the module being shown (home: brand purple); headers, tables and cards use it. */
export function AccentScope({ modules, children }: { modules: readonly ModuleDef[]; children: ReactNode }) {
  const pathname = usePathname();
  const m = modules.find((x) => x.pages.some((p) => isActive(pathname, p.href)));
  return (
    <div className="min-w-0 flex-1" style={{ "--accent": m ? colorOf(m.key) : HOME_COLOR } as CSSProperties}>
      {children}
    </div>
  );
}
