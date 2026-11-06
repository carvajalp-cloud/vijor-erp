import { Card, Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { PageIntro } from "@/components/page-intro";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/otros-servicios", t.other.metaTitle, t.other.metaDescription);

export default function OtherServicesPage() {
  const o = t.other;
  return (
    <>
      <PageIntro title={o.title} text={o.intro} />
      <Section>
        <Container>
          <div className="grid gap-6 md:grid-cols-2">
            {Object.entries(o.items).map(([slug, item]) => (
              <Card key={slug}>
                <h2 className="text-xl font-bold text-brand-dark">{item.title}</h2>
                <p className="mt-2 leading-7 text-muted">{item.summary}</p>
                <Link href={`/otros-servicios/${slug}`} className="mt-4 inline-block font-semibold text-brand hover:underline">
                  {t.common.learnMore} →
                </Link>
              </Card>
            ))}
          </div>
          <div className="mt-10 flex flex-col gap-3 sm:flex-row">
            <Link href="/catalogo" className={buttonClasses("secondary")}>
              {o.catalogCta}
            </Link>
            <Link href="/contacto" className={buttonClasses("primary")}>
              {o.quoteCta}
            </Link>
          </div>
        </Container>
      </Section>
    </>
  );
}
