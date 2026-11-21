import { Card, Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { PageIntro } from "@/components/page-intro";
import { BASE_PATH, LINES, lineCopy, linePath } from "@/lib/equipment";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata(BASE_PATH, t.equipment.metaTitle, t.equipment.metaDescription);

export default function EquipmentPage() {
  const e = t.equipment;
  return (
    <>
      <PageIntro title={e.title} text={e.intro} crumbs={[{ name: e.title, path: BASE_PATH }]} />
      <Section>
        <Container>
          <div className="grid gap-6 md:grid-cols-2">
            {LINES.map((slug) => {
              const line = lineCopy(slug);
              return (
                <Card key={slug}>
                  <h2 className="text-xl font-bold text-brand-dark">{line.title}</h2>
                  <p className="mt-2 leading-7 text-muted">{line.summary}</p>
                  <p className="mt-2 leading-7 text-ink">{line.hook}</p>
                  <Link href={linePath(slug)} className="mt-4 inline-block font-semibold text-brand hover:underline">
                    {t.common.learnMore} →
                  </Link>
                </Card>
              );
            })}
          </div>
          <div className="mt-10">
            <Link href="/contacto" className={buttonClasses("primary")}>
              {e.quoteCta}
            </Link>
          </div>
        </Container>
      </Section>
    </>
  );
}
