import { Inter, Poppins } from "next/font/google";
import Link from "next/link";
import type { ReactNode } from "react";

import { FinalCta, HomeFooter } from "./home-bottom";
import { HomeHeader } from "./home-top";
import { DISPLAY, type HomeCtx, Section, WRAP } from "./home-ui";

import { flagOn } from "@/components/promise";
import { getServices } from "@/lib/catalogo";
import { publicEnv } from "@/lib/env";
import { bonoOpen, homePrices, waLink } from "@/lib/home";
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

/** Prices from catalogo and the promise flags, shared by the home page and its section pages. */
export async function homeCtx(): Promise<HomeCtx> {
  const [services, bono, garantia, cuotas, asistente, reporte, fundadores] = await Promise.all([
    getServices(),
    flagOn("bono_primer_mes_2027"),
    flagOn("garantia_30_dias"),
    flagOn("instalacion_3_cuotas"),
    flagOn("asistente_whatsapp_24_7"),
    flagOn("reporte_mensual_automatico"),
    flagOn("instalacion_gratis_fundadores"),
  ]);
  const f = { bono: bonoOpen(bono), garantia, cuotas, asistente, reporte, fundadores };
  return {
    p: homePrices(services),
    f,
    wa: publicEnv.whatsapp,
    waGeneral: waLink(publicEnv.whatsapp, h.wa.diagnostico),
  };
}

/** Header, final call and footer of the 2027 design around a page's sections. */
export function HomeShell({ ctx, children, final = true }: { ctx: HomeCtx; children: ReactNode; final?: boolean }) {
  return (
    <div
      data-home="2027"
      className={`${display.variable} ${sans.variable} w-full overflow-hidden bg-white font-[family-name:var(--font-home-sans)] leading-[normal] text-[#14102B] [&_h2]:!tracking-normal [&_h3]:!tracking-normal`}
    >
      <HomeHeader ctx={ctx} />
      {children}
      {final && <FinalCta ctx={ctx} />}
      <HomeFooter />
    </div>
  );
}

/** Short title band at the top of a section page. */
export function PageHead({ title, text }: { title: string; text?: string }) {
  return (
    <Section name="page-head" className="bg-[#30098B] text-white">
      <div className={`${WRAP} py-14`}>
        <Link href="/" className="text-[14px] font-semibold text-[#DCE3FF] no-underline hover:text-white">
          {h.pages.back}
        </Link>
        <h1 className={`${DISPLAY} mb-0 mt-3 text-[clamp(32px,6vw,48px)] font-extrabold leading-[1.1]`}>{title}</h1>
        {text && <p className="mb-0 mt-3 max-w-[700px] text-[18px] text-[#DCE3FF]">{text}</p>}
      </div>
    </Section>
  );
}

/** Cards on the home page that lead to the section pages. */
export function Explore() {
  const s = h.pages.explore;
  return (
    <Section name="explorar" className="py-20">
      <div className={WRAP}>
        <h2 className={`${DISPLAY} m-0 text-[clamp(26px,5vw,36px)] font-extrabold`}>{s.title}</h2>
        <div className="mt-8 grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-[18px]">
          {s.items.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              className="box-border flex min-h-[120px] flex-col rounded-[22px] border border-[#E6E3F3] bg-white p-6 text-[#14102B] no-underline hover:border-[#30098B]"
            >
              <span className="text-[19px] font-extrabold">{i.title} →</span>
              <span className="mt-2 text-[15px] leading-[1.5] text-[#55506F]">{i.text}</span>
            </Link>
          ))}
        </div>
      </div>
    </Section>
  );
}
