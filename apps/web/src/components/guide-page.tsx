import { Container, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { Faq } from "@/components/faq";
import { Glyph, SECTION_GLYPH } from "@/components/glyph";
import { type GuideSection, getGuide, listGuides } from "@/lib/guides";
import { type Crumb, pageMetadata } from "@/lib/seo";

/** The closing call to action of each section: the plan or page that solves what the guide explains. */
const NEXT_STEP: Record<GuideSection, { title: string; href: string; label: string }> = {
  internet: { title: "¿Quieres que nos encarguemos de tu conexión?", href: "/internet", label: "Conoce Conecta" },
  wifi: { title: "¿Quieres un wifi que funcione en toda la oficina?", href: "/internet", label: "Conoce Conecta" },
  redes: { title: "¿Quieres que diseñemos y administremos tu red?", href: "/equipos-y-licencias/redes", label: "Ver redes y wifi" },
  ciberseguridad: { title: "¿Quieres a alguien cuidando la seguridad de tu empresa?", href: "/soporte-ti", label: "Ver planes de soporte" },
  microsoft: { title: "¿Necesitas licencias o ayuda con Microsoft 365?", href: "/equipos-y-licencias/microsoft-365", label: "Ver Microsoft 365" },
  equipos: { title: "¿Necesitas equipos para tu oficina?", href: "/equipos-y-licencias/computadoras", label: "Ver computadoras" },
  videovigilancia: { title: "¿Quieres cámaras que sí graben cuando las necesitas?", href: "/equipos-y-licencias/camaras", label: "Ver cámaras" },
  problemas: { title: "¿Prefieres que lo resolvamos nosotros?", href: "/soporte-ti", label: "Ver planes de soporte" },
};

export function guideCrumbs(section: GuideSection): Crumb[] {
  const base: Crumb[] = [{ name: "Guías", path: "/guias" }];
  return section === "problemas" ? [...base, { name: "Problemas y soluciones", path: "/problemas" }] : base;
}

export async function guideParams(section: GuideSection) {
  return (await listGuides(section)).map((g) => ({ slug: g.slug }));
}

export async function guideMetadata(section: GuideSection, params: Promise<{ slug: string }>): Promise<Metadata> {
  const { slug } = await params;
  const guide = await getGuide(section, slug);
  return guide ? pageMetadata(`/${section}/${slug}`, guide.title, guide.description) : {};
}

export async function GuidePage({ section, params }: { section: GuideSection; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = await getGuide(section, slug);
  if (!guide) notFound();
  const next = NEXT_STEP[section];
  return (
    <Container className="max-w-3xl py-12">
      <Breadcrumbs items={[...guideCrumbs(section), { name: guide.heading, path: `/${section}/${slug}` }]} />
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-brand-soft text-brand-dark">
        <Glyph name={SECTION_GLYPH[section] ?? "guia"} className="h-7 w-7" />
      </span>
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">{guide.heading}</h1>
      <article className="prose-guide mt-8" dangerouslySetInnerHTML={{ __html: guide.html }} />
      {guide.faq.length > 0 ? (
        <div className="mt-12">
          <Faq title="Preguntas frecuentes" items={guide.faq} />
        </div>
      ) : null}
      <aside className="mt-12 rounded-2xl bg-brand-dark px-6 py-8 text-white" data-testid="guide-next-step">
        <h2 className="text-xl font-bold">{next.title}</h2>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <Link href={next.href} className={buttonClasses("primary", "md", "bg-white text-brand-dark hover:bg-brand-soft")}>
            {next.label}
          </Link>
          <Link href="/contacto" className={buttonClasses("secondary", "md", "border-white text-white hover:bg-white/10")}>
            Solicitar cotización
          </Link>
        </div>
      </aside>
    </Container>
  );
}
