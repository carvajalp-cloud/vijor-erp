"use client";

import { usePathname } from "next/navigation";

import { unsentCount, useSync } from "@/lib/sync";
import { t } from "@/lib/t";

/** Plain links, not next/link: every tab is a document navigation the service worker can answer offline (N26). */
const ITEMS: readonly { href: string; label: string; paths: readonly string[] }[] = [
  { href: "/", label: t.nav.today, paths: ["/", "/visita"] },
  { href: "/tickets", label: t.nav.tickets, paths: ["/tickets", "/ticket"] },
  { href: "/pendientes", label: t.nav.pending, paths: ["/pendientes"] },
  { href: "/cuenta", label: t.nav.account, paths: ["/cuenta"] },
];

export function BottomNav() {
  const pathname = usePathname();
  const count = unsentCount(useSync());
  return (
    <nav aria-label={t.nav.label} className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white pb-[env(safe-area-inset-bottom)]">
      <ul className="mx-auto grid max-w-lg grid-cols-4">
        {ITEMS.map((item) => {
          const active = item.paths.includes(pathname);
          return (
            <li key={item.href}>
              <a
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-semibold ${active ? "text-brand" : "text-muted hover:text-ink"}`}
              >
                <span>{item.label}</span>
                {item.href === "/pendientes" && count > 0 ? (
                  <span className="rounded-full bg-amber-500 px-1.5 text-[10px] leading-4 text-white">{count}</span>
                ) : null}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
