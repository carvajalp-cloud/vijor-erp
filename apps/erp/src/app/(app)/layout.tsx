import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { auth, signOut } from "@/auth";
import { ModuleNav } from "@/components/module-nav";
import { visibleModules } from "@/lib/modules";

/** Every ERP page reads the session and live service data: never pre-render at build time. */
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  if (!session?.roles.length) redirect("/login");
  // One section per module (lib/modules.ts); the role gates live there too.
  const modules = visibleModules(session.roles);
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
          <span className="font-extrabold">
            <span className="text-brand">Vijor</span> ERP
          </span>
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-md px-3 py-1 text-sm font-medium hover:bg-slate-100">Menú</summary>
            <div className="absolute right-0 z-10 mt-2 w-64 rounded-xl border border-line bg-white p-2 shadow-lg">
              <ModuleNav modules={modules} compact />
            </div>
          </details>
        </header>
        <main className="mx-auto max-w-6xl p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
