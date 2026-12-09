import { Container, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { Faq } from "@/components/faq";
import { Glyph, SECTION_GLYPH } from "@/components/glyph";
import { type GuideSection, getGuide, listGuides } from "@/lib/guides";
import { type Crumb, pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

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
  const next = t.home2027.pages.guideCta;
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
          <Link href="/nuestros-servicios" className={buttonClasses("primary", "md", "bg-white text-brand-dark hover:bg-brand-soft")}>
            {next.services}
          </Link>
          <Link href="/cotizar" className={buttonClasses("secondary", "md", "border-white text-white hover:bg-white/10")}>
            {next.quote}
          </Link>
        </div>
      </aside>
    </Container>
  );
}
