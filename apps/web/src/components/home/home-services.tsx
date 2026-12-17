import Image from "next/image";
import type { ComponentType } from "react";

import { DISPLAY, Eyebrow, H2, type HomeCtx, Section, WRAP } from "./home-ui";
import { MailQuote } from "./mail-quote";

import { AsistenteIllustration } from "@/components/illustrations/service-asistente";
import { InternetIllustration } from "@/components/illustrations/service-internet";
import { RespaldoIllustration } from "@/components/illustrations/service-respaldo";
import { SeguridadIllustration } from "@/components/illustrations/service-seguridad";
import { VigiladoIllustration } from "@/components/illustrations/service-vigilado";
import { WifiIllustration } from "@/components/illustrations/service-wifi";
import { SLUG_BY_CARD } from "@/lib/fichas";
import { type HomePrices, fill, usd, waLink } from "@/lib/home";
import { t } from "@/lib/t";

const h = t.home2027;
/** One service of the copy; optional keys exist only on some items of es-PA.json. */
interface Item {
  id: string;
  tag: string;
  title: string;
  text: string;
  steps: string[];
  unit: string;
  imageAlt: string;
  alt?: { tag: string; title: string; text: string; steps: string[] };
  stepsNoReport?: Record<string, string>;
  plusPrice?: boolean;
  quote?: string;
}

/** Per service: the illustration, its card colour and which catalogue price it shows. */
const LOOK: Record<string, { Art: ComponentType; card: string; price: keyof HomePrices | null }> = {
  vigilado: { Art: VigiladoIllustration, card: "#F3F5FF", price: "vigilado" },
  respaldo: { Art: RespaldoIllustration, card: "#FFF4EC", price: "respaldo" },
  seguridad: { Art: SeguridadIllustration, card: "#EEFBF3", price: "seguridad" },
  asistente: { Art: AsistenteIllustration, card: "#F3F5FF", price: "asistente" },
  wifi: { Art: WifiIllustration, card: "#FFF4EC", price: "wifi" },
  internet: { Art: InternetIllustration, card: "#EEFBF3", price: null },
};

export interface ShownService {
  id: string;
  tag: string;
  title: string;
  text: string;
  steps: string[];
  unit: string;
  imageAlt: string;
  /** "US$25", "+ US$20", "Cotízalo" or the "ask us" text when the catalogue has no price */
  price: string;
  priceUnit: string;
}

/** Applies the promise flags (asistente 24/7, monthly report) and the catalogue prices to the approved copy. */
export function shownServices(ctx: HomeCtx): ShownService[] {
  return (h.services.items as Item[]).map((i) => {
    const base = i.alt && !ctx.f.asistente ? { ...i, ...i.alt } : i;
    const steps = base.steps.map((s, n) => (!ctx.f.reporte && i.stepsNoReport?.[String(n)]) || s);
    const look = LOOK[i.id]!;
    const amount = look.price ? ctx.p[look.price] : null;
    let price: string;
    let priceUnit = i.unit;
    if (i.quote) price = i.quote;
    else if (amount) price = `${i.plusPrice ? h.services.plus : ""}${usd(amount)}`;
    else {
      price = h.money.askPrice;
      priceUnit = h.money.askPriceUnit;
    }
    return {
      id: i.id,
      tag: base.tag,
      title: base.title,
      text: base.text,
      steps,
      unit: i.unit,
      imageAlt: i.imageAlt,
      price,
      priceUnit,
    };
  });
}

export function Services({ ctx }: { ctx: HomeCtx }) {
  const s = h.services;
  const items = shownServices(ctx);
  return (
    <Section name="servicios" id="servicios" className="py-24">
      <div className={WRAP}>
        <Eyebrow>{s.eyebrow}</Eyebrow>
        <H2 className="max-w-[840px]">{s.title}</H2>
        <p className="mb-0 mt-[14px] max-w-[760px] text-[18px] leading-[1.6] text-[#55506F]">{s.lead}</p>
        <nav aria-label={s.chipsLabel} className="mt-7 flex flex-wrap gap-[10px]">
          {items.map((i, n) => (
            <a
              key={i.id}
              href={`#svc-${i.id}`}
              className="box-border inline-flex min-h-11 items-center gap-2 rounded-full border border-[#E6E3F3] bg-white px-4 py-[10px] text-[14px] font-semibold text-[#14102B] no-underline hover:text-[#30098B]"
            >
              <span className="font-extrabold text-[#2E5BFF]">{String(n + 1).padStart(2, "0")}</span>
              {i.title}
            </a>
          ))}
        </nav>
        <div className="mt-10 flex flex-col gap-7">
          {items.map((i, n) => {
            const { Art, card } = LOOK[i.id]!;
            const even = n % 2 === 0;
            return (
              <article
                key={i.id}
                id={`svc-${i.id}`}
                className={`flex scroll-mt-4 flex-wrap items-center gap-[clamp(20px,3vw,40px)] rounded-[32px] border border-[#E6E3F3] p-[clamp(18px,4vw,40px)] ${even ? "flex-row bg-white" : "flex-row-reverse bg-[#FAFAFE]"}`}
              >
                <div className="relative min-w-0 flex-[1_1_340px] pb-10">
                  <div className="relative aspect-[4/3] w-full overflow-hidden rounded-3xl shadow-[0_24px_50px_rgba(20,16,43,.18)]">
                    <Image
                      src={`/img/svc-${i.id}.jpg`}
                      alt={i.imageAlt}
                      fill
                      sizes="(max-width: 860px) calc(100vw - 80px), 500px"
                      className="object-cover"
                    />
                  </div>
                  <div
                    className="absolute -right-2 bottom-0 w-[48%] min-w-[170px] rounded-[22px] border-4 border-white p-[6px] shadow-[0_16px_36px_rgba(20,16,43,.22)]"
                    style={{ background: card }}
                  >
                    <Art />
                  </div>
                </div>
                <div className="min-w-0 flex-[1_1_440px]">
                  <div className="flex items-center gap-3">
                    <span
                      className={`${DISPLAY} rounded-[10px] bg-[#30098B] px-[10px] py-[6px] text-[15px] font-extrabold text-white`}
                    >
                      {String(n + 1).padStart(2, "0")}
                    </span>
                    <span className="text-[14px] font-bold uppercase tracking-[1px] text-[#2E5BFF]">
                      {i.tag}
                    </span>
                  </div>
                  <h3 className="mb-0 mt-[14px] text-[34px] font-extrabold leading-[1.1]">{i.title}</h3>
                  <p className="mb-0 mt-3 text-[17px] leading-[1.6] text-[#55506F]">{i.text}</p>
                  <ul className="mb-0 mt-5 flex list-none flex-col gap-3 p-0 text-[15.5px] text-[#2B2645]">
                    {i.steps.map((step, k) => (
                      <li key={step} className="flex items-start gap-3">
                        <span className="flex h-[26px] flex-[0_0_26px] items-center justify-center rounded-full bg-[#F3F5FF] text-[13px] font-extrabold text-[#2E5BFF]">
                          {k + 1}
                        </span>
                        <span className="leading-[1.55]">{step}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-6 flex flex-wrap items-center gap-4">
                    <div className="rounded-2xl bg-[#F3F5FF] px-[18px] py-3">
                      <span className={`${DISPLAY} text-[28px] font-extrabold text-[#30098B]`}>
                        {i.price}
                      </span>{" "}
                      <span className="font-semibold text-[#55506F]">{i.priceUnit}</span>
                    </div>
                    <a
                      href={waLink(ctx.wa, fill(h.wa.service, { servicio: i.title }))}
                      className="inline-flex min-h-11 items-center font-bold text-[#2E5BFF] no-underline hover:text-[#30098B]"
                    >
                      {s.cta}
                    </a>
                    <MailQuote plan={i.id} />
                    {SLUG_BY_CARD[i.id] ? (
                      <a href={`/servicios/${SLUG_BY_CARD[i.id]}`} className="inline-flex min-h-11 items-center font-bold text-[#2E5BFF] no-underline hover:text-[#30098B]">
                        {t.fichas.labels.seeSheet}
                      </a>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </Section>
  );
}
