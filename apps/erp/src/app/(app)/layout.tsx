import { buttonClasses } from "@vijor/ui";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { auth, signOut } from "@/auth";
import { AutoFilter } from "@/components/auto-filter";
import { MobileBottomBar, MobileModuleBar } from "@/components/mobile-nav";
import { ModuleNav } from "@/components/module-nav";
import { visibleModules } from "@/lib/modules";

/** Every ERP page reads the session and live service data: never pre-render at build time. */
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  if (!session?.roles.length) redirect("/login");
  // One section per module (lib/modules.ts); the role gates live there too.
  const modules = visibleModules(session.roles);
  const signOutAction = async () => {
    "use server";
    await signOut({ redirectTo: "/login" });
  };
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-white md:flex">
        <div className="px-5 py-5 text-lg font-extrabold">
          <span className="text-brand">Vijor</span> <span className="text-brand-dark">ERP</span>
        </div>
        <ModuleNav modules={modules} />
        <div className="border-t border-line p-4 text-xs text-muted">
          <p className="font-medium text-ink">{session.user?.name}</p>
          <p>{session.roles.join(", ")}</p>
          <form action={signOutAction}>
            <button type="submit" className="mt-2 text-brand hover:underline">
              Salir
            </button>
          </form>
        </div>
      </aside>
      <div className="flex-1">
        {/* Phone: no drop-down menu (owner QA 2026-11-08) — big "Inicio" button, the module's pages as buttons, a bottom bar. */}
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-white px-3 py-2 md:hidden">
          <Link href="/" className="font-extrabold">
            <span className="text-brand">Vijor</span> ERP
          </Link>
          <div className="flex items-center gap-2">
            <Link href="/" className={buttonClasses("secondary", "sm")}>
              Inicio
            </Link>
            <form action={signOutAction}>
              <button type="submit" className={buttonClasses("ghost", "sm")}>
                Salir
              </button>
            </form>
          </div>
        </header>
        <MobileModuleBar modules={modules} />
        <main className="mx-auto max-w-6xl p-4 pb-24 sm:p-6 md:pb-6">{children}</main>
        <MobileBottomBar modules={modules} />
        <AutoFilter />
      </div>
    </div>
  );
}
