import { Badge, Card, Container, Section } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { PageIntro } from "@/components/page-intro";
import { getProducts } from "@/lib/catalogo";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/catalogo", t.catalog.metaTitle, t.catalog.metaDescription);
export const revalidate = 300;

export default async function CatalogPage() {
  const c = t.catalog;
  const products = await getProducts();
  const categories = Object.entries(c.categories).filter(([key]) => products.some((p) => p.category === key));

  return (
    <>
      <PageIntro title={c.title} text={c.intro} />
      <Section>
        <Container>
          {products.length === 0 ? <p className="text-muted">{c.empty}</p> : null}
          {categories.map(([key, label]) => (
            <div key={key} className="mb-12" id={key}>
              <h2 className="text-2xl font-bold text-ink">{label}</h2>
              <ul className="mt-6 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {products
                  .filter((p) => p.category === key)
                  .map((p) => (
                    <li key={p.slug}>
                      <Card className="flex h-full flex-col">
                        <Badge className="self-start">{label}</Badge>
                        <h3 className="mt-3 text-lg font-bold text-ink">
                          <Link href={`/catalogo/${p.slug}`} className="hover:text-brand">
                            {p.name}
                          </Link>
                        </h3>
                        <p className="mt-2 flex-1 leading-7 text-muted">{p.summary}</p>
                        <Link href={`/catalogo/${p.slug}#cotizacion`} className="mt-4 font-semibold text-brand hover:underline">
                          {t.common.requestQuote} →
                        </Link>
                      </Card>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </Container>
      </Section>
    </>
  );
}
