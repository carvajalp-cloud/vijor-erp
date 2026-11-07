"use client";

import { type ReactNode, useEffect } from "react";

import { BottomNav } from "@/components/bottom-nav";
import { SyncBadge } from "@/components/sync-badge";
import { Notice } from "@/components/ui";
import { startSync, unsentCount, useSync } from "@/lib/sync";
import { needsLoginText, t } from "@/lib/t";

function loginHref(): string {
  const back = typeof window === "undefined" ? "/" : `${window.location.pathname}${window.location.search}`;
  return `/login?callbackUrl=${encodeURIComponent(back)}`;
}

/**
 * The static shell around every technician page (CONTRACT §10.1): header with the SyncBadge, the connectivity and
 * session banners, the page, and the bottom nav. Starts the sync triggers once per page load. Reads no session on the
 * server: the HTML is the same for every user (N26).
 */
export function ShellFrame({ children }: { children: ReactNode }) {
  const s = useSync();
  useEffect(() => {
    startSync();
  }, []);
  const banners = s.needsLogin || !s.online || !s.storage || s.failed > 0;
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-white">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-3 px-4 py-3">
          <a href="/" className="text-lg font-extrabold text-brand">
            {t.app.name}
          </a>
          <SyncBadge />
        </div>
      </header>
      {banners ? (
        <div className="mx-auto max-w-lg space-y-2 px-4 pt-3">
          {s.needsLogin ? (
            <Notice tone="error">
              {needsLoginText(unsentCount(s))}{" "}
              <a className="font-semibold underline" href={loginHref()}>
                {t.sync.loginAction}
              </a>
            </Notice>
          ) : null}
          {!s.online ? <Notice tone="warn">{t.sync.offline}</Notice> : null}
          {!s.storage ? <Notice tone="error">{t.sync.storageUnavailable}</Notice> : null}
          {s.failed > 0 && !s.needsLogin ? (
            <Notice tone="error">
              {t.sync.failedBanner}{" "}
              <a className="font-semibold underline" href="/pendientes">
                {t.nav.pending}
              </a>
            </Notice>
          ) : null}
        </div>
      ) : null}
      <main className="mx-auto w-full max-w-lg px-4 pb-28 pt-4">{children}</main>
      <BottomNav />
    </div>
  );
}
