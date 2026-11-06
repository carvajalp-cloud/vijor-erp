import { Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { LeadForm } from "@/components/lead-form";
import { PageIntro } from "@/components/page-intro";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

const items = t.other.items;
type Slug = keyof typeof items;
const slugs = Object.keys(items) as Slug[];

export const dynamicParams = false;
export function generateStaticParams() {
  return slugs.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const item = items[slug as Slug];
  return item ? pageMetadata(`/otros-servicios/${slug}`, `${item.title} para empresas | ${t.company.name}`, item.metaDescription) : {};
}

export default async function OtherServicePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const item = items[slug as Slug];
  if (!item) notFound();
  return (
    <>
      <PageIntro title={item.title} text={item.summary} />
      <Section>
        <Container className="max-w-3xl">
          {item.body.map((p) => (
            <p key={p} className="mt-4 leading-8 text-muted">
              {p}
            </p>
          ))}
          {slug === "equipos" ? (
            <Link href="/catalogo" className={buttonClasses("secondary", "md", "mt-8")}>
              {t.other.catalogCta}
            </Link>
          ) : null}
        </Container>
      </Section>
      <Section className="bg-slate-50" id="cotizacion">
        <Container className="max-w-3xl">
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{t.other.quoteCta}</h2>
          <div className="mt-8">
            <LeadForm kind="cotizacion" context={{ productSlug: slug }} showMessage showUsers successText={t.catalog.quote.success} submitLabel={t.common.requestQuote} />
          </div>
        </Container>
      </Section>
    </>
  );
}
