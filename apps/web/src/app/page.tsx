import { Card, Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { Faq } from "@/components/faq";
import { Glyph, type GlyphName, SECTION_GLYPH } from "@/components/glyph";
import { OfficeMap } from "@/components/office-map";
import { flagOn } from "@/components/promise";
import { getFlags } from "@/lib/catalogo";
import { LINES, lineCopy, linePath } from "@/lib/equipment";
import { securityItems } from "@/lib/security";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

/** One glyph per pain, in the order of t.home.pains.items: link down, no backup, paid emergencies, unknown protection. */
const PAIN_GLYPHS: GlyphName[] = ["caida", "respaldo", "reloj", "firewall"];

export const metadata: Metadata = pageMetadata("/", t.home.metaTitle, t.home.metaDescription);
export const revalidate = 300;

export default async function HomePage() {
  const h = t.home;
  const [visit, whatsapp, combo, flags] = await Promise.all([flagOn("visita_gratis_2h"), flagOn("soporte_whatsapp_ilimitado"), flagOn("combo_10"), getFlags()]);
  const steps = [visit ? h.steps.visit : h.steps.visitFallback, h.steps.install, whatsapp ? h.steps.whatsapp : h.steps.whatsappFallback];
  // A1 (D32): the sourced figure always; each concrete point only behind its own flag; the title only when one is ON.
  const securityKeys = securityItems(flags);

  return (
    <>
      <div className="border-b border-line bg-white">
        <Container className="grid items-center gap-10 py-14 sm:py-20 lg:grid-cols-[1fr_1.05fr] lg:gap-14">
          <div className="max-w-2xl">
            <h1 className="text-4xl font-extrabold tracking-tight text-ink sm:text-6xl">{h.hero.title}</h1>
            <p className="mt-6 text-lg leading-8 text-muted sm:text-xl">{h.hero.subtitle}</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link href="/internet" className={buttonClasses("primary", "lg")}>
                {h.hero.ctaInternet}
              </Link>
              <Link href="/soporte-ti" className={buttonClasses("secondary", "lg")}>
                {h.hero.ctaSupport}
              </Link>
            </div>
          </div>
          <OfficeMap lit="all" animate label="Mapa de la red de una oficina: internet, firewall, switch, wifi, computadoras, impresora, cámaras y Microsoft 365, todo administrado por Vijor Networks." />
        </Container>
      </div>

      <Section data-testid="home-security">
        <Container>
          <figure className="max-w-3xl rounded-2xl border border-line bg-white p-6 sm:p-8">
            <blockquote className="text-xl font-semibold leading-8 text-ink sm:text-2xl" data-testid="security-stat">
              {h.security.stat}
            </blockquote>
            <figcaption className="mt-3 text-sm text-muted" data-testid="security-source">
              {h.security.source}
            </figcaption>
          </figure>
          {securityKeys.length > 0 ? (
            <div className="mt-10">
              <h2 className="text-2xl font-bold text-ink sm:text-3xl">{h.security.title}</h2>
              <ul className="mt-6 grid gap-4 sm:grid-cols-2" data-testid="security-items">
                {securityKeys.map((k) => (
                  <li key={k} className="flex gap-3 rounded-xl border border-line bg-white p-5 text-ink" data-testid={`security-${k}`}>
                    <span aria-hidden="true" className="text-brand">
                      ✓
                    </span>
                    {h.security.items[k]}
                  </li>
                ))}
              </ul>
              <Link href="/soporte-ti" className="mt-6 inline-block font-semibold text-brand hover:underline">
                {h.security.cta} →
              </Link>
            </div>
          ) : null}
        </Container>
      </Section>

      <Section>
        <Container>
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{h.pillars.title}</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-2">
            <Card>
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-brand-soft text-brand-dark">
                <Glyph name="internet" className="h-7 w-7" />
              </span>
              <h3 className="mt-4 text-xl font-bold text-brand-dark">{h.pillars.internet.title}</h3>
              <p className="mt-3 leading-7 text-muted">{h.pillars.internet.text}</p>
              <Link href="/internet" className="mt-4 inline-block font-semibold text-brand hover:underline">
                {h.pillars.internet.cta} →
              </Link>
            </Card>
            <Card>
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-brand-soft text-brand-dark">
                <Glyph name="soporte" className="h-7 w-7" />
              </span>
              <h3 className="mt-4 text-xl font-bold text-brand-dark">{h.pillars.support.title}</h3>
              <p className="mt-3 leading-7 text-muted">{h.pillars.support.text}</p>
              <Link href="/soporte-ti" className="mt-4 inline-block font-semibold text-brand hover:underline">
                {h.pillars.support.cta} →
              </Link>
            </Card>
          </div>
          {combo ? (
            <Card className="mt-6 border-brand/40 bg-brand-soft/50" data-testid="promise-combo_10">
              <h3 className="text-lg font-bold text-brand-dark">{h.pillars.combo.title}</h3>
              <p className="mt-2 leading-7 text-muted">{h.pillars.combo.text}</p>
            </Card>
          ) : null}
        </Container>
      </Section>

      <Section className="bg-slate-50">
        <Container>
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{h.pains.title}</h2>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2">
            {h.pains.items.map((item, i) => (
              <li key={item} className="flex items-center gap-4 rounded-xl border border-line bg-white p-5 text-ink">
                <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-700">
                  <Glyph name={PAIN_GLYPHS[i] ?? "problemas"} className="h-6 w-6" />
                </span>
                {item}
              </li>
            ))}
          </ul>
        </Container>
      </Section>

      <Section>
        <Container>
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{h.steps.title}</h2>
          <ol className="mt-8 grid gap-6 md:grid-cols-3">
            {steps.map((s, i) => (
              <li key={s.title} className="rounded-xl border border-line p-6">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-brand text-sm font-bold text-white">{i + 1}</span>
                <h3 className="mt-4 text-lg font-bold text-ink">{s.title}</h3>
                <p className="mt-2 leading-7 text-muted">{s.text}</p>
              </li>
            ))}
          </ol>
        </Container>
      </Section>

      <Section className="bg-slate-50">
        <Container>
          <Faq title={h.faq.title} items={h.faq.items} />
        </Container>
      </Section>

      <Section>
        <Container className="rounded-2xl bg-brand-dark px-6 py-12 text-center text-white sm:px-12">
          <h2 className="text-2xl font-bold sm:text-3xl">{h.cta.title}</h2>
          <p className="mx-auto mt-3 max-w-2xl text-white/80">{h.cta.text}</p>
          <Link href={visit ? "/agenda" : "/contacto"} className={buttonClasses("primary", "lg", "mt-8 bg-white text-brand-dark hover:bg-brand-soft")} data-testid="home-cta">
            {visit ? h.cta.button : h.cta.buttonFallback}
          </Link>
        </Container>
      </Section>

      <Section className="pt-0">
        <Container>
          <div className="text-center" data-testid="home-equipment-band">
            <p className="text-sm text-muted">{t.equipment.homeBand}</p>
            <ul className="mt-4 flex flex-wrap justify-center gap-2 sm:gap-3">
              {LINES.map((slug) => (
                <li key={slug}>
                  <Link
                    href={linePath(slug)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 py-2 text-sm font-medium text-ink hover:border-brand hover:text-brand"
                  >
                    <Glyph name={SECTION_GLYPH[slug] ?? "computadoras"} className="h-5 w-5 text-brand" />
                    {lineCopy(slug).short}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </Section>
    </>
  );
}
