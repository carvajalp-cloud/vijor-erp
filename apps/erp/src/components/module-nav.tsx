"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { HOME_COLOR, type ModuleDef, colorOf } from "@/lib/modules";

/**
 * The module menu: "Inicio", then one section per module. A module with several pages is a foldable group (its pages
 * indented under the module name); a module with one page is a single link carrying the module name. The current
 * module and page are highlighted (`aria-current`). `compact` = the mobile menu: only the current group starts open.
 */
export function ModuleNav({ modules, compact = false }: { modules: readonly ModuleDef[]; compact?: boolean }) {
  const pathname = usePathname();
  const isActive = (href: string): boolean => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  const dot = (color: string) => <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />;
  const link = (href: string, label: string, base: string, color?: string) => (
    <Link
      key={href}
      href={href}
      aria-current={isActive(href) ? "page" : undefined}
      className={`${base} flex items-center gap-2 ${isActive(href) ? "bg-white/15 text-white" : "text-indigo-100 hover:bg-white/10"}`}
    >
      {color ? dot(color) : null}
      {label}
    </Link>
  );

  return (
    <nav aria-label="Módulos" className={compact ? "space-y-1" : "flex-1 space-y-1 px-3"}>
      {link("/", "Inicio", "rounded-md px-3 py-2 text-sm font-semibold", HOME_COLOR)}
      {modules.map((m) => {
        const current = m.pages.some((p) => isActive(p.href));
        if (m.pages.length === 1) {
          return (
            <div key={m.key} className="pt-1">
              {link(m.pages[0]!.href, m.label, "rounded-md px-3 py-2 text-sm font-semibold", colorOf(m.key))}
            </div>
          );
        }
        return (
          <details key={m.key} open={current || !compact} className="group pt-1">
            <summary
              className={`flex cursor-pointer list-none items-center gap-2 rounded-md px-3 py-2 text-sm font-semibold hover:bg-white/10 ${
                current ? "text-white" : "text-indigo-100"
              }`}
            >
              {dot(colorOf(m.key))}
              {m.label}
              <span aria-hidden="true" className="ml-auto inline-block w-3 text-xs text-indigo-300 transition-transform group-open:rotate-90">
                ▸
              </span>
            </summary>
            <div className="ml-4 mt-1 space-y-0.5 border-l border-white/15 pl-2">
              {m.pages.map((p) => link(p.href, p.label, "rounded-md px-3 py-1.5 text-sm"))}
            </div>
          </details>
        );
      })}
    </nav>
  );
}
