import { Badge, Container, Section } from "@vijor/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { LeadForm } from "@/components/lead-form";
import { PageIntro } from "@/components/page-intro";
import { getProduct, getProducts } from "@/lib/catalogo";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const revalidate = 300;
export const dynamicParams = true;

export async function generateStaticParams() {
  return (await getProducts()).map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const p = await getProduct(slug);
  return p ? pageMetadata(`/catalogo/${slug}`, `${p.name} | ${t.catalog.title}`, p.summary) : {};
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await getProduct(slug);
  if (!p || !p.active) notFound();
  const specs = Object.entries(p.specs ?? {});
  return (
    <>
      <PageIntro title={p.name} text={p.summary}>
        <Badge className="mt-4">{t.catalog.categories[p.category]}</Badge>
      </PageIntro>
      <Section>
        <Container className="max-w-3xl">
          {p.description ? <p className="leading-8 text-muted">{p.description}</p> : null}
          {specs.length > 0 ? (
            <>
              <h2 className="mt-8 text-xl font-bold text-ink">{t.catalog.specs}</h2>
              <dl className="mt-4 grid gap-2 sm:grid-cols-2">
                {specs.map(([k, v]) => (
                  <div key={k} className="rounded-lg border border-line p-3">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{k}</dt>
                    <dd className="mt-1 text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : null}
        </Container>
      </Section>
      <Section className="bg-slate-50" id="cotizacion">
        <Container className="max-w-3xl">
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{t.catalog.quote.title}</h2>
          <p className="mt-2 leading-7 text-muted">{t.catalog.quote.text}</p>
          <p className="mt-2 text-sm text-muted">
            {t.catalog.quote.product}: <strong>{p.name}</strong>
          </p>
          <div className="mt-8">
            <LeadForm kind="cotizacion" context={{ productSlug: p.slug }} showMessage successText={t.catalog.quote.success} submitLabel={t.common.requestQuote} />
          </div>
        </Container>
      </Section>
    </>
  );
}
