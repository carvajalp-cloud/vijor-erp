import type { Metadata } from "next";

import { t } from "@/lib/t";

/**
 * `/offline` (CONTRACT §10.1): precached by the service worker and shown for a navigation that fails without a cached
 * shell. Static, outside the middleware, no personal data.
 */
export const dynamic = "force-static";

export const metadata: Metadata = { title: t.offline.title };

export default function OfflinePage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-xl border border-line bg-white p-6 text-center shadow-sm">
        <p className="text-sm font-semibold text-brand">{t.app.name}</p>
        <h1 className="mt-2 text-2xl font-extrabold text-ink">{t.offline.title}</h1>
        <p className="mt-2 text-sm text-muted">{t.offline.text}</p>
        <a
          href="/"
          className="mt-6 inline-flex h-11 items-center justify-center rounded-full bg-brand px-5 font-semibold text-white hover:bg-brand-dark"
        >
          {t.offline.retry}
        </a>
      </div>
    </main>
  );
}
