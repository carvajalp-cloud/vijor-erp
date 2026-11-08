import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { auth, signOut } from "@/auth";

/** Every ERP page reads the session and live service data: never pre-render at build time. */
export const dynamic = "force-dynamic";

/** `roles`: shown only to those roles (Phase 4 §10.1: Facturación for admin, contador and coordinador; Phase 6 §13.3: Contabilidad, Mercadeo). */
const nav: { href: string; label: string; roles?: readonly string[] }[] = [
  { href: "/", label: "Inicio" },
  { href: "/leads", label: "Leads" },
  { href: "/cotizaciones", label: "Cotizaciones" },
  { href: "/mercadeo", label: "Mercadeo", roles: ["admin", "ventas"] },
  { href: "/contratos", label: "Contratos" },
  { href: "/clientes", label: "Clientes" },
  { href: "/tickets", label: "Mesa de ayuda" },
  { href: "/facturacion", label: "Facturación", roles: ["admin", "contador", "coordinador"] },
  { href: "/contabilidad", label: "Contabilidad", roles: ["admin", "contador"] },
  { href: "/agenda", label: "Agenda" },
  { href: "/monitoreo", label: "Monitoreo" },
  { href: "/inventario", label: "Inventario" },
  { href: "/mensajes", label: "Mensajes" },
  { href: "/catalogo", label: "Catálogo" },
];

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  if (!session?.roles.length) redirect("/login");
  const roles = session.roles;
  const items = nav.filter((n) => !n.roles || n.roles.some((r) => roles.includes(r)));
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-white md:flex">
        <div className="px-5 py-5 text-lg font-extrabold">
          <span className="text-brand">Vijor</span> <span className="text-brand-dark">ERP</span>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          {items.map((n) => (
            <Link key={n.href} href={n.href} className="block rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-brand-soft">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-line p-4 text-xs text-muted">
          <p className="font-medium text-ink">{session.user?.name}</p>
          <p>{session.roles.join(", ")}</p>
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/login" });
            }}
          >
            <button type="submit" className="mt-2 text-brand hover:underline">
              Salir
            </button>
          </form>
        </div>
      </aside>
      <div className="flex-1">
        <header className="flex items-center justify-between border-b border-line bg-white px-4 py-3 md:hidden">
          <span className="font-extrabold"><span className="text-brand">Vijor</span> ERP</span>
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-md px-3 py-1 text-sm font-medium hover:bg-slate-100">Menú</summary>
            <nav className="absolute right-0 mt-2 w-48 rounded-xl border border-line bg-white p-2 shadow-lg">
              {items.map((n) => (
                <Link key={n.href} href={n.href} className="block rounded-md px-3 py-2 text-sm hover:bg-brand-soft">
                  {n.label}
                </Link>
              ))}
            </nav>
          </details>
        </header>
        <main className="mx-auto max-w-6xl p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
