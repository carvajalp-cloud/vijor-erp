import { Container } from "@vijor/ui";
import Link from "next/link";

import { Logo } from "@/components/logo";
import { t } from "@/lib/t";

export function Footer() {
  const c = t.company;
  return (
    <footer className="mt-16 border-t border-line bg-slate-50">
      <Container className="grid gap-10 py-12 md:grid-cols-4">
        <div className="md:col-span-1">
          <Logo className="text-lg" />
          <p className="mt-3 text-sm text-muted">{t.footer.tagline}</p>
          <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-brand-dark">{c.slogan}</p>
        </div>
        <div>
          <h2 className="text-sm font-semibold text-ink">{t.footer.services}</h2>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            <li><Link href="/internet" className="hover:text-brand">{t.nav.internet}</Link></li>
            <li><Link href="/soporte-ti" className="hover:text-brand">{t.nav.support}</Link></li>
            <li><Link href="/otros-servicios" className="hover:text-brand">{t.nav.other}</Link></li>
            <li><Link href="/catalogo" className="hover:text-brand">{t.footer.catalog}</Link></li>
          </ul>
        </div>
        <div>
          <h2 className="text-sm font-semibold text-ink">{t.footer.company}</h2>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            <li><Link href="/nosotros" className="hover:text-brand">{t.nav.about}</Link></li>
            <li><Link href="/contacto" className="hover:text-brand">{t.nav.contact}</Link></li>
            <li><a href={`tel:${c.phoneIntl}`} className="hover:text-brand">{c.phoneDisplay}</a></li>
            <li><a href={`mailto:${c.email}`} className="hover:text-brand">{c.email}</a></li>
          </ul>
        </div>
        <div>
          <h2 className="text-sm font-semibold text-ink">{t.footer.legal}</h2>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            <li><Link href="/terminos" className="hover:text-brand">{t.footer.terms}</Link></li>
            <li><Link href="/privacidad" className="hover:text-brand">{t.footer.privacy}</Link></li>
            <li><Link href="/cookies" className="hover:text-brand">{t.footer.cookies}</Link></li>
          </ul>
        </div>
      </Container>
      <div className="border-t border-line">
        <Container className="flex flex-col gap-1 py-4 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            {c.legalName} · {c.ruc} · {c.address}
          </p>
          <p>
            {c.since}. {t.footer.rights}
          </p>
        </Container>
      </div>
    </footer>
  );
}
