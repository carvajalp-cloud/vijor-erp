import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { auth, signOut } from "@/auth";
import { load } from "@/lib/api";
import { requireMfa } from "@/lib/auth-guards";
import { isPortalCustomer } from "@/lib/route-decision";
import { meSchema } from "@/lib/schemas";
import { type MessageKey, t } from "@/lib/t";

/** Every portal page reads the session and live service data: never pre-rendered at build time. */
export const dynamic = "force-dynamic";

const NAV: { href: string; key: MessageKey; m365?: boolean }[] = [
  { href: "/", key: "nav.home" },
  { href: "/tickets", key: "nav.tickets" },
  { href: "/facturas", key: "nav.invoices" },
  { href: "/equipos", key: "nav.equipment" },
  { href: "/visitas", key: "nav.visits" },
  { href: "/microsoft-365", key: "nav.m365", m365: true },
  { href: "/bitacora", key: "nav.bitacora" },
  { href: "/reportes", key: "nav.reports" },
];

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  if (!session?.accessToken || session.error) redirect("/login");
  if (!isPortalCustomer(session)) redirect("/sin-acceso");
  // Phase 7 (§13.3): defence in depth when the middleware's environment differs (PORTAL_MFA_ENFORCED, read at run time)
  if (!requireMfa(session)) redirect("/login?mfa=1");
  const me = await load("clientes", "/portal/me", meSchema);
  // "Microsoft 365" appears only when the account's tenant is linked (§12.1)
  const items = NAV.filter((n) => !n.m365 || (me.ok && me.data.m365.linked));
  const company = me.ok ? me.data.company : null;
  const logout = async () => {
    "use server";
    await signOut({ redirectTo: "/login" });
  };
  const links = items.map((n) => (
    <Link key={n.href} href={n.href} className="block rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-brand-soft" data-testid={`nav-${n.href.slice(1) || "inicio"}`}>
      {t(n.key)}
    </Link>
  ));
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-white md:flex">
        <div className="px-5 py-5">
          <p className="text-lg font-extrabold">
            <span className="text-brand">Vijor</span> <span className="text-brand-dark">Networks</span>
          </p>
          <p className="text-xs text-muted">{t("app.name")}</p>
        </div>
        <nav className="flex-1 space-y-1 px-3">{links}</nav>
        <div className="border-t border-line p-4 text-xs text-muted">
          {company ? <p className="font-semibold text-ink" data-testid="company">{company}</p> : null}
          <p>{session.user?.name}</p>
          <form action={logout}>
            <button type="submit" className="mt-2 text-brand hover:underline" data-testid="logout">
              {t("nav.logout")}
            </button>
          </form>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between border-b border-line bg-white px-4 py-3 md:hidden">
          <span className="font-extrabold">
            <span className="text-brand">Vijor</span> Networks
          </span>
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-md px-3 py-1 text-sm font-medium hover:bg-slate-100">{t("nav.menu")}</summary>
            <nav className="absolute right-0 z-10 mt-2 w-52 rounded-xl border border-line bg-white p-2 shadow-lg">
              {links}
              <form action={logout}>
                <button type="submit" className="block w-full rounded-md px-3 py-2 text-left text-sm text-brand hover:bg-brand-soft">
                  {t("nav.logout")}
                </button>
              </form>
            </nav>
          </details>
        </header>
        <main className="mx-auto max-w-6xl p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
