import type { ReactNode } from "react";

import { docsEnv } from "@/documentos/lib/env";
import { t } from "@/documentos/lib/t";

/**
 * Public document pages (phase 13): opened from a tokenized link (WhatsApp or e-mail), no session. A light shell with
 * the company name and a way back to the site; the page itself carries `robots: noindex` (root layout).
 */
export default function DocumentsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-white">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <a href={docsEnv.siteUrl} className="text-lg font-extrabold tracking-tight text-ink">
            {t.company.name}
          </a>
          <a href={`https://wa.me/${docsEnv.whatsapp}`} className="text-sm font-semibold text-brand" rel="noopener">
            {t.company.phoneDisplay}
          </a>
        </div>
      </header>
      <main>{children}</main>
      <footer className="mt-16 border-t border-line">
        <div className="mx-auto max-w-5xl px-4 py-8 text-sm text-muted">
          <p>
            {t.company.legalName} · {t.company.ruc}
          </p>
          <p className="mt-1">
            <a href={`${docsEnv.siteUrl}/privacidad`} className="underline">
              {t.links.privacy}
            </a>{" "}
            ·{" "}
            <a href={`${docsEnv.siteUrl}/terminos`} className="underline">
              {t.links.terms}
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
