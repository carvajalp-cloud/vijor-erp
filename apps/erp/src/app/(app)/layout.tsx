import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { auth, signOut } from "@/auth";
import { AccentScope } from "@/components/accent";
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
      <aside className="erp-side sticky top-0 hidden h-screen w-64 shrink-0 flex-col overflow-y-auto md:flex">
        <div className="px-5 py-5 text-lg font-extrabold">
          Vijor <span className="text-indigo-300">ERP</span>
        </div>
        <ModuleNav modules={modules} />
        <div className="border-t border-white/10 p-4 text-xs text-indigo-200">
          <p className="font-medium text-white">{session.user?.name}</p>
          <p>{session.roles.join(", ")}</p>
          <form action={signOutAction}>
            <button type="submit" className="mt-2 font-semibold text-white hover:underline">
              Salir
            </button>
          </form>
        </div>
      </aside>
      <AccentScope modules={modules}>
        {/* Phone: no drop-down menu (owner QA 2026-11-08) — big "Inicio" button, the module's pages as buttons, a bottom bar. */}
        <header className="erp-side sticky top-0 z-10 flex items-center justify-between gap-2 px-3 py-2 md:hidden">
          <Link href="/" className="font-extrabold">
            Vijor <span className="text-indigo-300">ERP</span>
          </Link>
          <div className="flex items-center gap-2">
            <Link href="/" className="inline-flex min-h-10 items-center rounded-full bg-white/15 px-4 text-sm font-semibold text-white">
              Inicio
            </Link>
            <form action={signOutAction}>
              <button type="submit" className="min-h-10 px-2 text-sm text-indigo-100">
                Salir
              </button>
            </form>
          </div>
        </header>
        <MobileModuleBar modules={modules} />
        <main className="mx-auto max-w-6xl p-4 pb-24 sm:p-6 md:pb-6">{children}</main>
        <MobileBottomBar modules={modules} />
        <AutoFilter />
      </AccentScope>
    </div>
  );
}
