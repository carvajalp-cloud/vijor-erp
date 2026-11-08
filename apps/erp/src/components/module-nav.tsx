"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import type { ModuleDef } from "@/lib/modules";

/**
 * The module menu: "Inicio", then one section per module. A module with several pages is a foldable group (its pages
 * indented under the module name); a module with one page is a single link carrying the module name. The current
 * module and page are highlighted (`aria-current`). `compact` = the mobile menu: only the current group starts open.
 */
export function ModuleNav({ modules, compact = false }: { modules: readonly ModuleDef[]; compact?: boolean }) {
  const pathname = usePathname();
  const isActive = (href: string): boolean => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  const link = (href: string, label: string, base: string) => (
    <Link
      key={href}
      href={href}
      aria-current={isActive(href) ? "page" : undefined}
      className={`${base} ${isActive(href) ? "bg-brand-soft text-brand-dark" : "text-ink hover:bg-brand-soft"}`}
    >
      {label}
    </Link>
  );

  return (
    <nav aria-label="Módulos" className={compact ? "space-y-1" : "flex-1 space-y-1 px-3"}>
      {link("/", "Inicio", "block rounded-md px-3 py-2 text-sm font-semibold")}
      {modules.map((m) => {
        const current = m.pages.some((p) => isActive(p.href));
        if (m.pages.length === 1) {
          return (
            <div key={m.key} className="pt-1">
              {link(m.pages[0]!.href, m.label, "block rounded-md px-3 py-2 text-sm font-semibold")}
            </div>
          );
        }
        return (
          <details key={m.key} open={current || !compact} className="group pt-1">
            <summary
              className={`flex cursor-pointer list-none items-center gap-2 rounded-md px-3 py-2 text-sm font-semibold hover:bg-brand-soft ${
                current ? "text-brand-dark" : "text-ink"
              }`}
            >
              <span aria-hidden="true" className="inline-block w-3 text-xs text-muted transition-transform group-open:rotate-90">
                ▸
              </span>
              {m.label}
            </summary>
            <div className="ml-5 mt-1 space-y-0.5 border-l border-line pl-2">
              {m.pages.map((p) => link(p.href, p.label, "block rounded-md px-3 py-1.5 text-sm"))}
            </div>
          </details>
        );
      })}
    </nav>
  );
}
