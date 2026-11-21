import { Card, Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { Glyph, SECTION_GLYPH } from "@/components/glyph";
import { OfficeMap } from "@/components/office-map";
import { PageIntro } from "@/components/page-intro";
import { BASE_PATH, LINES, lineCopy, linePath } from "@/lib/equipment";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata(BASE_PATH, t.equipment.metaTitle, t.equipment.metaDescription);

export default function EquipmentPage() {
  const e = t.equipment;
  return (
    <>
      <PageIntro title={e.title} text={e.intro} crumbs={[{ name: e.title, path: BASE_PATH }]} art={<OfficeMap lit="all" label="Mapa de una oficina con todo su equipo: red, wifi, computadoras, impresora, cámaras y Microsoft 365." />} />
      <Section>
        <Container>
          <div className="grid gap-6 md:grid-cols-2">
            {LINES.map((slug) => {
              const line = lineCopy(slug);
              return (
                <Card key={slug}>
                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-brand-soft text-brand-dark">
                    <Glyph name={SECTION_GLYPH[slug] ?? "computadoras"} className="h-7 w-7" />
                  </span>
                  <h2 className="mt-4 text-xl font-bold text-brand-dark">{line.title}</h2>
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
