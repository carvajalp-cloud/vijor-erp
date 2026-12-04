"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import type { ModuleDef } from "@/lib/modules";

const isActive = (pathname: string, href: string): boolean => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

/**
 * Phone only (owner QA 2026-11-08: "botones grandes, sin opciones desplegables"): under the header, the pages of the
 * current module as a row of big buttons. Nothing on the home, which is the module hub itself.
 */
export function MobileModuleBar({ modules }: { modules: readonly ModuleDef[] }) {
  const pathname = usePathname();
  const current = modules.find((m) => m.pages.some((p) => isActive(pathname, p.href)));
  // a single-page module has nothing to switch between: the page title already names it
  if (!current || current.pages.length < 2) return null;
  return (
    <div className="border-b border-line bg-white px-3 py-2 md:hidden" data-testid="mobile-module-bar">
      <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{current.label}</p>
      <div className="mt-1 flex gap-2 overflow-x-auto pb-1">
        {current.pages.map((p) => {
          const active = isActive(pathname, p.href);
          return (
            <Link
              key={p.href}
              href={p.href}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-semibold ${
                active ? "border-transparent text-white" : "border-line bg-white text-ink"
              }`}
              style={active ? { background: "var(--accent)" } : undefined}
            >
              {p.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

const QUICK = [
  { href: "/", label: "Inicio" },
  { href: "/tickets", label: "Tickets" },
  { href: "/agenda", label: "Agenda" },
  { href: "/leads", label: "Leads" },
  { href: "/clientes", label: "Clientes" },
] as const;

/** Phone only: a fixed bottom bar with the everyday destinations the user is allowed to see (at most five). */
export function MobileBottomBar({ modules }: { modules: readonly ModuleDef[] }) {
  const pathname = usePathname();
  const allowed = new Set(modules.flatMap((m) => m.pages.map((p) => p.href)));
  const items = QUICK.filter((i) => i.href === "/" || allowed.has(i.href));
  return (
    <nav
      aria-label="Accesos rápidos"
      data-testid="mobile-bottom-bar"
      className="fixed inset-x-0 bottom-0 z-20 grid border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((i) => {
        const active = isActive(pathname, i.href);
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-14 flex-col items-center justify-center gap-1 text-xs font-semibold ${active ? "" : "text-muted"}`}
            style={active ? { color: "var(--accent)" } : undefined}
          >
            <span aria-hidden="true" className={`h-1.5 w-8 rounded-full ${active ? "" : "bg-slate-200"}`} style={active ? { background: "var(--accent)" } : undefined} />
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}
