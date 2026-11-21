import { Card, Container, Section } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { JsonLd } from "@/components/json-ld";
import { LeadForm } from "@/components/lead-form";
import { MAP_FOCUS, OfficeMap } from "@/components/office-map";
import { PageIntro } from "@/components/page-intro";
import { flagOn } from "@/components/promise";
import { getPlans, internetPlan } from "@/lib/catalogo";
import { money } from "@/lib/format";
import { listGuides } from "@/lib/guides";
import { pageMetadata, serviceJsonLd } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/internet", t.internet.metaTitle, t.internet.metaDescription);
export const revalidate = 300;

export default async function InternetPage() {
  const i = t.internet;
  const [plans, prices, guides, weResolve] = await Promise.all([
    getPlans(),
    flagOn("precios_planes"),
    listGuides("internet"),
    flagOn("internet_lo_resolvemos"),
  ]);
  const conecta = internetPlan(plans);

  return (
    <>
      <PageIntro title={i.title} text={i.intro} crumbs={[{ name: t.nav.internet, path: "/internet" }]} art={<OfficeMap lit={MAP_FOCUS["internet"]} label="Mapa de la oficina con el enlace de internet, el firewall y el wifi resaltados: lo que administra Conecta." />} />
      {prices && conecta ? <JsonLd data={serviceJsonLd({ name: i.plan.title, path: "/internet", description: i.plan.text, price: conecta.price ?? "", unit: "mes por sede", region: true })} /> : null}
      <Section>
        <Container>
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{i.offerings.title}</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {i.offerings.items.map((o) => (
              <Card key={o.title}>
                <h3 className="text-lg font-bold text-brand-dark">{o.title}</h3>
                <p className="mt-2 leading-7 text-muted">{o.text}</p>
              </Card>
            ))}
          </div>
        </Container>
      </Section>

      {weResolve ? (
        <Section className="bg-slate-50">
          <Container>
            <Card data-testid="promise-internet_lo_resolvemos">
              <p className="text-lg font-semibold text-ink">{t.promises.internet_lo_resolvemos}</p>
            </Card>
          </Container>
        </Section>
      ) : null}

      {prices && conecta ? (
        <Section className="bg-slate-50">
          <Container>
            <Card className="md:flex md:items-center md:justify-between" data-testid="plan-conecta">
              <div>
                <h2 className="text-2xl font-bold text-ink">{i.plan.title}</h2>
                <p className="mt-2 max-w-2xl leading-7 text-muted">{i.plan.text}</p>
              </div>
              <p className="mt-6 flex items-baseline gap-2 md:mt-0">
                <span className="text-4xl font-extrabold text-brand-dark">{money(conecta.price)}</span>
                <span className="text-muted">
                  {t.common.perMonth} {i.plan.priceNote}
                </span>
              </p>
            </Card>
          </Container>
        </Section>
      ) : null}

      <Section id="cobertura">
        <Container className="max-w-3xl">
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{i.coverage.title}</h2>
          <p className="mt-2 leading-7 text-muted">{i.coverage.text}</p>
          <div className="mt-8">
            <LeadForm kind="cobertura" showZone showMessage successText={i.coverage.success} submitLabel={i.plan.cta} />
          </div>
        </Container>
      </Section>

      {guides.length > 0 ? (
        <Section className="bg-slate-50">
          <Container>
            <h2 className="text-2xl font-bold text-ink sm:text-3xl">{i.guides.title}</h2>
            <p className="mt-2 text-muted">{i.guides.text}</p>
            <ul className="mt-6 grid gap-4 md:grid-cols-2">
              {guides.map((g) => (
                <li key={g.slug}>
                  <Link href={`/internet/${g.slug}`} className="block rounded-xl border border-line bg-white p-5 hover:border-brand">
                    <h3 className="font-semibold text-ink">{g.title}</h3>
                    <p className="mt-1 text-sm text-muted">{g.description}</p>
                  </Link>
                </li>
              ))}
            </ul>
          </Container>
        </Section>
      ) : null}
    </>
  );
}
