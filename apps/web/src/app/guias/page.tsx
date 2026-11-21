import { Container, Section } from "@vijor/ui";
import type { Metadata } from "next";

import { Glyph, SECTION_GLYPH } from "@/components/glyph";
import { GuideList } from "@/components/guide-list";
import { PageIntro } from "@/components/page-intro";
import { GUIDE_SECTIONS, SECTION_TITLES, listGuides } from "@/lib/guides";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata(
  "/guias",
  "Guías de internet, redes y soporte de TI para empresas en Panamá",
  "Guías prácticas para pequeñas empresas: internet, wifi, redes, ciberseguridad, Microsoft 365, equipos, cámaras y solución de problemas frecuentes.",
);

export default async function GuidesPage() {
  const groups = (await Promise.all(GUIDE_SECTIONS.map(async (s) => ({ s, guides: await listGuides(s) })))).filter((g) => g.guides.length > 0);
  return (
    <>
      <PageIntro
        title="Guías"
        text="Lo que revisamos en cada oficina, explicado para que puedas decidir con datos: internet, wifi, redes, seguridad, Microsoft 365, equipos y cámaras."
        crumbs={[{ name: "Guías", path: "/guias" }]}
      />
      <Section>
        <Container>
          {groups.map(({ s, guides }) => (
            <div key={s} className="mb-12" id={s}>
              <h2 className="flex items-center gap-3 text-2xl font-bold text-ink">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft text-brand-dark">
                  <Glyph name={SECTION_GLYPH[s] ?? "guia"} className="h-6 w-6" />
                </span>
                {SECTION_TITLES[s]}
              </h2>
              <GuideList guides={guides} />
            </div>
          ))}
        </Container>
      </Section>
    </>
  );
}
