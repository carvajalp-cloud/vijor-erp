import { Container, Section } from "@vijor/ui";
import type { Metadata } from "next";

import { GuideList } from "@/components/guide-list";
import { PageIntro } from "@/components/page-intro";
import { listGuides } from "@/lib/guides";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata(
  "/problemas",
  "Problemas y soluciones de TI en la oficina",
  "Internet que se cae, wifi con zonas muertas, correos en spam, cámaras que no graban: cómo encontrar la causa de las fallas más frecuentes de la oficina.",
);

export default async function ProblemsPage() {
  const guides = await listGuides("problemas");
  return (
    <>
      <PageIntro
        title="Problemas y soluciones"
        text="Las fallas que más vemos en las oficinas, con las mediciones que separan una causa de otra antes de comprar nada."
        crumbs={[
          { name: "Guías", path: "/guias" },
          { name: "Problemas y soluciones", path: "/problemas" },
        ]}
      />
      <Section>
        <Container>
          <GuideList guides={guides} />
        </Container>
      </Section>
    </>
  );
}
