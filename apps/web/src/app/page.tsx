import type { Metadata } from "next";
import { Inter, Poppins } from "next/font/google";

import {
  Bono,
  Contract,
  Faq,
  FinalCta,
  HomeFooter,
  Pricing,
  Rubros,
  Videos,
  faqItems,
} from "@/components/home/home-bottom";
import { Services } from "@/components/home/home-services";
import { HomeHeader, Hero, HowItWorks, Pains, Trust } from "@/components/home/home-top";
import type { HomeCtx } from "@/components/home/home-ui";
import { JsonLd } from "@/components/json-ld";
import { flagOn } from "@/components/promise";
import { getServices } from "@/lib/catalogo";
import { publicEnv } from "@/lib/env";
import { bonoOpen, homePrices, waLink } from "@/lib/home";
import { faqJsonLd, localBusinessJsonLd, pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

/** Home 2027 type: Poppins for headings (replaces --font-display inside the page) and Inter for the text. */
const display = Poppins({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  display: "swap",
  variable: "--font-display",
});
// Inter as one variable file (400–800) instead of five static ones: fewer font requests before the first paint
const sans = Inter({ subsets: ["latin"], display: "swap", variable: "--font-home-sans" });

const h = t.home2027;

export const metadata: Metadata = pageMetadata("/", h.metaTitle, h.metaDescription);
export const revalidate = 300;

/**
 * Home page 2027 (phase 10, design approved 2026-12-08: docs/web-2027). Prices from catalogo `GET /services`;
 * every promise behind its content flag; the bonus also switches itself off after 31/01/2027 23:59 Panamá.
 */
export default async function HomePage() {
  const [services, bono, garantia, cuotas, asistente, reporte] = await Promise.all([
    getServices(),
    flagOn("bono_primer_mes_2027"),
    flagOn("garantia_30_dias"),
    flagOn("instalacion_3_cuotas"),
    flagOn("asistente_whatsapp_24_7"),
    flagOn("reporte_mensual_automatico"),
  ]);
  const f = { bono: bonoOpen(bono), garantia, cuotas, asistente, reporte };
  const ctx: HomeCtx = {
    p: homePrices(services),
    f,
    wa: publicEnv.whatsapp,
    waGeneral: waLink(publicEnv.whatsapp, f.bono ? h.wa.general : h.wa.generalNoBono),
  };
  const faq = faqItems(ctx).map((i) => ({
    q: i.q,
    a: i.link ? `${i.a} ${i.link.text}${i.link.after}` : i.a,
  }));

  return (
    <div
      data-home="2027"
      className={`${display.variable} ${sans.variable} w-full overflow-hidden bg-white font-[family-name:var(--font-home-sans)] leading-[normal] text-[#14102B] [&_h2]:!tracking-normal [&_h3]:!tracking-normal`}
    >
      <HomeHeader ctx={ctx} />
      <Hero ctx={ctx} />
      <Trust ctx={ctx} />
      <Pains />
      <HowItWorks ctx={ctx} />
      <Services ctx={ctx} />
      <Rubros ctx={ctx} />
      <Videos />
      <Pricing ctx={ctx} />
      <Contract ctx={ctx} />
      {f.bono && <Bono ctx={ctx} />}
      <Faq ctx={ctx} />
      <FinalCta ctx={ctx} />
      <HomeFooter />
      <JsonLd data={localBusinessJsonLd()} />
      <JsonLd data={faqJsonLd(faq)} />
    </div>
  );
}
