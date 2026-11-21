import { Card, Container, Section } from "@vijor/ui";
import type { Metadata } from "next";
import Image from "next/image";

import { OfficeMap } from "@/components/office-map";
import { PageIntro } from "@/components/page-intro";
import founder from "@/content/founder.json";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/nosotros", t.about.metaTitle, t.about.metaDescription);

export default function AboutPage() {
  const a = t.about;
  return (
    <>
      <PageIntro title={a.title} text={a.intro} crumbs={[{ name: a.title, path: "/nosotros" }]} art={<OfficeMap lit="all" label="Mapa de una oficina completa: la red, los equipos, la información y la conexión que cuida Vijor Networks." />} />
      <Section>
        <Container>
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{a.founder.title}</h2>
          <Card className="mt-8 md:flex md:gap-8">
            {founder.photo ? <Image src={founder.photo} alt={a.founder.photoAlt} width={240} height={240} className="h-60 w-60 rounded-xl object-cover" /> : null}
            <div>
              <h3 className="text-xl font-bold text-ink">{a.founder.name}</h3>
              <p className="text-sm font-semibold uppercase tracking-wide text-brand-dark">{a.founder.role}</p>
              <p className="mt-3 leading-7 text-muted">{a.founder.bio}</p>
              {founder.quote ? <blockquote className="mt-4 border-l-4 border-brand pl-4 text-lg italic text-ink">“{founder.quote}”</blockquote> : null}
            </div>
          </Card>
        </Container>
      </Section>
      <Section className="bg-slate-50">
        <Container>
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{a.values.title}</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {a.values.items.map((v) => (
              <Card key={v.title}>
                <h3 className="text-lg font-bold text-brand-dark">{v.title}</h3>
                <p className="mt-2 leading-7 text-muted">{v.text}</p>
              </Card>
            ))}
          </div>
        </Container>
      </Section>
    </>
  );
}
