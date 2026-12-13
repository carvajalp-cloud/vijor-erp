import { Container, Section } from "@vijor/ui";
import type { Metadata } from "next";

import { Autodiagnostico } from "@/components/autodiagnostico";
import { PageIntro } from "@/components/page-intro";
import { pageMetadata } from "@/lib/seo";

/** Phase O3 — reached from the link the vendedora or the agent sends (`?e=`); kept out of search results. */
export const metadata: Metadata = {
  ...pageMetadata("/autodiagnostico", "Autodiagnóstico gratis | Vijor Networks", "Revisa la conexión de tu negocio en 3 minutos desde tu celular."),
  robots: { index: false, follow: false },
};

export default function AutodiagnosticoPage() {
  return (
    <>
      <PageIntro title="Autodiagnóstico gratis" text="Revisamos la conexión de tu negocio en 3 minutos, desde tu celular." crumbs={[{ name: "Autodiagnóstico", path: "/autodiagnostico" }]} />
      <Section>
        <Container className="max-w-xl">
          <Autodiagnostico />
        </Container>
      </Section>
    </>
  );
}