import { Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { Faq } from "@/components/faq";
import { JsonLd } from "@/components/json-ld";
import { LeadForm } from "@/components/lead-form";
import { MAP_FOCUS, OfficeMap } from "@/components/office-map";
import { PageIntro } from "@/components/page-intro";
import { PlanCards } from "@/components/plan-cards";
import { addonPrice, getAddons, getFlags, getPlans, getPromotions, promotionAvailable, supportPlans } from "@/lib/catalogo";
import { money } from "@/lib/format";
import { pageMetadata, serviceJsonLd } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/soporte-ti", t.support.metaTitle, t.support.metaDescription);
export const revalidate = 300;

export default async function SupportPage() {
  const s = t.support;
  const [plans, promotions, flags, addons] = await Promise.all([getPlans(), getPromotions(), getFlags(), getAddons()]);
  const support = supportPlans(plans);
  const promo = promotions.find((p) => p.code === "instalacion_gratis");
  const on = (k: string) => flags.has(k);
  // A1: every price comes from catalogo (/plans, /promotions, /addons); none is written in the copy.
  const extraUserPrice = on("precios_planes") ? addonPrice(addons, "usuario_adicional") : null;
  const extraVisitPrice = on("precios_planes") && on("visita_adicional_cotizada") ? addonPrice(addons, "visita_adicional") : null;

  // Conditions: factual lines always; promise lines only behind their flag (golden rule).
  const conditions: string[] = [];
  if (on("instalacion_gratis") && promo) {
    conditions.push(
      promotionAvailable(promo) ? s.conditions.installationFree.replace("{price}", money(promo.fallbackPrice)) : s.conditions.installationPaid.replace("{price}", money(promo.fallbackPrice)),
    );
  }
  if (on("contrato_12_meses")) conditions.push(s.conditions.contract);
  if (on("visitas_incluidas")) conditions.push(s.conditions.visitsNote);
  if (on("precio_congelado_12m")) conditions.push(s.conditions.priceFrozen);
  if (on("salida_por_sla")) conditions.push(s.conditions.slaExit);
  if (on("cobro_automatico")) conditions.push(s.conditions.billing);
  conditions.push(s.conditions.excludes);
  if (on("respuesta_remota_2h") && on("en_sitio_siguiente_dia")) conditions.push(s.conditions.sla);
  conditions.push(s.conditions.hours);
  if (on("garantia_primer_mes")) conditions.push(s.conditions.guarantee);
  conditions.push(s.conditions.coverage);
  if (on("confidencialidad_nda")) conditions.push(s.conditions.nda);

  const faq = [
    s.faq.items.computers,
    ...(on("internet_lo_resolvemos") ? [s.faq.items.internetDown] : []),
    ...(on("contrato_12_meses") && on("garantia_primer_mes") ? [s.faq.items.cancel] : []),
    s.faq.items.outside,
    ...(on("confidencialidad_nda") && on("confidencialidad_bitacora") ? [s.faq.items.security] : []),
  ];

  return (
    <>
      <PageIntro title={s.title} text={s.intro} crumbs={[{ name: t.nav.support, path: "/soporte-ti" }]} art={<OfficeMap lit={MAP_FOCUS["soporte"]} label="Mapa de la oficina con computadoras, laptops, impresora, red y correo resaltados: lo que cuida el soporte de TI." />} />
      {on("precios_planes")
        ? support.map((p) => (
            <JsonLd key={p.code} data={serviceJsonLd({ name: `Soporte de TI administrado: plan ${p.name}`, path: "/soporte-ti", description: t.common.upTo.replace("{n}", String(p.maxUsers)), price: p.price ?? "", unit: "mes" })} />
          ))
        : null}
      <Section>
        <Container>
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{s.plansTitle}</h2>
          <div className="mt-10">
            <PlanCards plans={support} extraUserPrice={extraUserPrice} extraVisitPrice={extraVisitPrice} />
          </div>
        </Container>
      </Section>

      <Section className="bg-slate-50">
        <Container>
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{s.conditionsTitle}</h2>
          <ul className="mt-6 grid gap-3 md:grid-cols-2" data-testid="conditions">
            {conditions.map((c) => (
              <li key={c} className="flex gap-3 rounded-xl border border-line bg-white p-4 text-ink">
                <span aria-hidden="true" className="text-brand">
                  ✓
                </span>
                {c}
              </li>
            ))}
          </ul>
          {on("un_solo_responsable") ? (
            <p className="mt-6 rounded-xl border border-brand/30 bg-white p-4 text-ink" data-testid="promise-un_solo_responsable">
              {t.promises.un_solo_responsable}
            </p>
          ) : null}
        </Container>
      </Section>

      {on("visita_gratis_2h") ? (
        <Section>
          <Container className="rounded-2xl bg-brand-dark px-6 py-12 text-center text-white sm:px-12">
            <h2 className="text-2xl font-bold sm:text-3xl">{s.bookingCta.title}</h2>
            <p className="mx-auto mt-3 max-w-2xl text-white/80">{s.bookingCta.text}</p>
            <Link href="/cotizar" className={buttonClasses("primary", "lg", "mt-8 bg-white text-brand-dark hover:bg-brand-soft")} data-testid="booking-cta">
              {s.bookingCta.button}
            </Link>
          </Container>
        </Section>
      ) : null}

      <Section id="interes">
        <Container className="max-w-3xl">
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{s.interest.title}</h2>
          <p className="mt-2 leading-7 text-muted">{s.interest.text}</p>
          <div className="mt-8">
            <LeadForm kind="planes" showUsers showMessage planOptions={support.map((p) => ({ code: p.code, name: p.name }))} successText={s.interest.success} />
          </div>
        </Container>
      </Section>

      <Section className="bg-slate-50">
        <Container>
          <Faq title={s.faq.title} items={faq} />
        </Container>
      </Section>
    </>
  );
}
