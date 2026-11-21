import { buttonClasses, Container } from "@vijor/ui";
import Link from "next/link";

import { Logo } from "@/components/logo";
import { t } from "@/lib/t";

const links = [
  { href: "/internet", label: t.nav.internet },
  { href: "/soporte-ti", label: t.nav.support },
  { href: "/equipos-y-licencias", label: t.nav.other },
  { href: "/nosotros", label: t.nav.about },
  { href: "/contacto", label: t.nav.contact },
];

/** No JavaScript: the mobile menu is a <details> element (keyboard and screen-reader friendly, zero bundle cost). */
export function Header() {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
      <Container className="flex h-16 items-center justify-between gap-4">
        <Link href="/" className="text-xl" aria-label={t.nav.home}>
          <Logo />
        </Link>
        <nav aria-label="Principal" className="hidden items-center gap-6 md:flex">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="text-sm font-medium text-ink hover:text-brand">
              {l.label}
            </Link>
          ))}
          <Link href="/contacto" className={buttonClasses("primary", "sm")}>
            {t.nav.cta}
          </Link>
        </nav>
        <details className="relative md:hidden">
          <summary className="list-none rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-slate-100 [&::-webkit-details-marker]:hidden">
            {t.nav.menu}
          </summary>
          <nav aria-label="Principal (móvil)" className="absolute right-0 mt-2 w-56 rounded-xl border border-line bg-white p-2 shadow-lg">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="block rounded-md px-3 py-2 text-sm font-medium text-ink hover:bg-brand-soft">
                {l.label}
              </Link>
            ))}
            <Link href="/contacto" className={buttonClasses("primary", "sm", "mt-2 w-full")}>
              {t.nav.cta}
            </Link>
          </nav>
        </details>
      </Container>
    </header>
  );
}
