import Image from "next/image";

import { Arrow, DISPLAY, Eyebrow, GiftIcon, H2, type HomeCtx, Icon, Section, WRAP, WaIcon } from "./home-ui";

import { FOUNDERS, GUARANTEE_DAYS, INSTALLMENTS, fill, usd, withItbms } from "@/lib/home";
import { t } from "@/lib/t";

const h = t.home2027;

/** Header of the home page only (components/header.tsx stays for every other page). */
export function HomeHeader({ ctx }: { ctx: HomeCtx }) {
  return (
    <header data-home-section="header" className="border-b border-[#E6E3F3] bg-white">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-6 py-3">
        <a href="/" className="flex items-center">
          <Image
            src="/img/logo-color.png"
            alt={h.logoAlt}
            width={956}
            height={704}
            className="h-[54px] w-auto"
          />
        </a>
        <nav
          aria-label={h.nav.label}
          className="flex flex-wrap gap-[26px] text-[15px] font-semibold max-[768px]:hidden"
        >
          {h.nav.links.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className="px-1 py-3 text-[#14102B] no-underline hover:text-[#30098B]"
            >
              {l.label}
            </a>
          ))}
        </nav>
        <a
          href={ctx.waGeneral}
          className="box-border inline-flex min-h-11 items-center gap-2 rounded-full bg-[#15803D] px-5 py-3 text-[15px] font-bold text-white no-underline hover:text-white"
        >
          <WaIcon />
          {h.nav.whatsapp}
          <span className="max-[768px]:hidden">&nbsp;{h.phoneDisplay}</span>
        </a>
      </div>
    </header>
  );
}

export function Hero({ ctx }: { ctx: HomeCtx }) {
  const { p, f } = ctx;
  const hero = h.hero;
  return (
    <Section name="inicio" id="inicio" className="bg-[#30098B] text-white">
      {/* gradient copied from the reference (too long for a readable utility class) */}
      <div
        className="w-full"
        style={{
          backgroundImage:
            "radial-gradient(circle at 85% 20%,rgba(46,91,255,.9),transparent 55%),linear-gradient(135deg,#30098B 0%,#2A2FC9 70%,#2E5BFF 100%)",
        }}
      >
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-14 px-6 pb-[92px] pt-[76px]">
          <div className="min-w-0 flex-[1_1_520px]">
            <p className="m-0 inline-flex items-center gap-2 rounded-full bg-white/[.14] px-[14px] py-2 text-[14px] font-semibold">
              <span className="live h-2 w-2 rounded-full bg-[#4ADE80]" />
              {hero.tag}
            </p>
            <h1 className="mb-0 mt-[22px] text-[clamp(36px,8vw,62px)] font-extrabold leading-[1.03] !tracking-[-1.5px]">
              {hero.title}
            </h1>
            <p className="mb-0 mt-[22px] max-w-[580px] text-[20px] leading-[1.55] text-[#DCE3FF]">
              {f.asistente ? hero.subtitle : hero.subtitleNoAssistant}
            </p>
            <div className="mt-8 flex flex-wrap gap-[14px]">
              <a
                href={ctx.waGeneral}
                className="box-border inline-flex min-h-[54px] items-center gap-[10px] rounded-full bg-white px-[26px] py-4 text-[17px] font-extrabold text-[#30098B] no-underline hover:text-[#30098B]"
              >
                {hero.ctaPrimary}
              </a>
              <a
                href="/cotizar"
                className="box-border inline-flex min-h-[54px] items-center rounded-full border-2 border-white/50 px-[26px] py-4 text-[17px] font-bold text-white no-underline hover:text-white"
              >
                {h.pages.ctaMail}
              </a>
              <a
                href="/como-funciona"
                className="box-border inline-flex min-h-[54px] items-center rounded-full border-2 border-white/50 px-[26px] py-4 text-[17px] font-bold text-white no-underline hover:text-white"
              >
                {hero.ctaSecondary}
              </a>
            </div>
            <p className="mb-0 mt-3 text-[14px] font-semibold text-[#DCE3FF]">{hero.ctaNote}</p>
            <div className="mt-9 flex flex-wrap items-center gap-6">
              {p.vigilado && (
                <div>
                  <div className={`${DISPLAY} text-[44px] font-extrabold leading-none`}>
                    {usd(p.vigilado)}
                    <span className="text-[18px] font-semibold">{h.money.perMonth}</span>
                  </div>
                  <div className="mt-[6px] text-[14px] text-white">
                    {fill(hero.withItbms, { total: usd(withItbms(p.vigilado, p.itbmsRate)) })}
                  </div>
                  <div className="mt-[2px] text-[14px] text-white">
                    {hero.noSwitch}
                    {f.garantia && ` · ${fill(hero.guarantee, { days: GUARANTEE_DAYS })}`}
                  </div>
                </div>
              )}
              {(f.bono || f.fundadores) && (
                <div className="flex items-center gap-[10px] rounded-[14px] bg-[#FFD84D] px-4 py-3 text-[15px] font-bold text-[#2A1A00]">
                  <GiftIcon />
                  <div>
                    {f.bono && <div data-promise="bono">{fill(hero.bono, { fecha: h.bono.dateShort })}</div>}
                    {f.fundadores && (
                      <div data-promise="fundadores">{fill(hero.fundadores, { founders: FOUNDERS })}</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-4">
            <div className="relative">
              <div className="relative aspect-[5/4] w-full overflow-hidden rounded-[28px] shadow-[0_30px_60px_rgba(10,0,60,.4)]">
                <Image
                  src="/img/hero.jpg"
                  alt={hero.imageAlt}
                  fill
                  priority
                  sizes="(max-width: 1100px) calc(100vw - 48px), 540px"
                  className="object-cover object-[center_30%]"
                />
              </div>
              <div className="absolute -bottom-[22px] -right-[10px] max-w-[240px] rounded-[16px_16px_4px_16px] bg-[#DCF8C6] px-[14px] py-3 text-[#0B2A12] shadow-[0_14px_30px_rgba(10,0,60,.3)]">
                <div className="text-[12px] font-bold text-[#0E7A3E]">{hero.bubbleFrom}</div>
                <div className="mt-[3px] text-[14px] leading-[1.4]">{hero.bubble}</div>
              </div>
            </div>
            <div className="relative mt-[14px] rounded-[22px] bg-white px-5 py-[18px] text-[#14102B] shadow-[0_24px_50px_rgba(10,0,60,.35)]">
              <div className="flex items-center justify-between">
                <div className="text-[15px] font-extrabold">{hero.panel.title}</div>
                <div className="flex items-center gap-[6px] text-[13px] font-bold text-[#0E7A3E]">
                  <span className="live h-[9px] w-[9px] rounded-full bg-[#16A34A]" />
                  {hero.panel.status}
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-[10px]">
                {hero.panel.stats.map((s, i) => (
                  <div key={s.label} className="rounded-xl bg-[#F3F5FF] p-[10px]">
                    <div className="text-[11px] text-[#55506F]">{s.label}</div>
                    <div
                      className={`${DISPLAY} text-[21px] font-extrabold ${i === 0 ? "text-[#2E5BFF]" : "text-[#30098B]"}`}
                    >
                      {s.value}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-[6px] text-[11px] text-[#6B6785]">{hero.panel.note}</div>
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}

export function Trust({ ctx }: { ctx: HomeCtx }) {
  const items = ctx.f.reporte ? [...h.trust.items, h.trust.report] : h.trust.items;
  return (
    <Section name="confianza" label={h.trust.label} className="border-b border-[#E6E3F3] bg-[#F6F5FC]">
      <div className="mx-auto flex max-w-[1200px] flex-wrap justify-center gap-x-12 gap-y-4 px-6 py-[22px] text-[15px] font-bold text-[#3A3558]">
        {items.map((i) => (
          <span key={i}>{i}</span>
        ))}
      </div>
    </Section>
  );
}

export function Pains() {
  const s = h.pains;
  return (
    <Section name="te-suena" className="py-24">
      <div className={WRAP}>
        <Eyebrow>{s.eyebrow}</Eyebrow>
        <H2 className="max-w-[780px]">{s.title}</H2>
        <div className="mt-11 grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-[22px]">
          {s.items.map((i) => (
            <div key={i.title} className="rounded-[22px] border border-[#E6E3F3] bg-[#FFF8F3] p-7">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFE4D1] text-[#C2410C]">
                <Icon name={i.icon} size={28} />
              </div>
              <h3 className="mb-0 mt-[18px] text-[22px]">{i.title}</h3>
              <p className="mb-0 mt-2 leading-[1.6] text-[#55506F]">{i.text}</p>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}

const STEP_ICONS: [string, string][] = [
  ["negocio", "#2E5BFF"],
  ["equipo", "#2E5BFF"],
  ["falla", "#E11D48"],
  ["aviso", "#16A34A"],
];

export function HowItWorks({ ctx }: { ctx: HomeCtx }) {
  const s = h.how;
  const { p, f } = ctx;
  const steps = s.steps.map((st, i) => (i === 3 && !f.reporte ? { ...st, text: s.step4NoReport } : st));
  const figures: { value: string; text: string }[] = [];
  if (p.instalacion)
    figures.push({
      value: usd(p.instalacion),
      text: f.cuotas ? fill(s.installText, { n: INSTALLMENTS }) : s.installTextNoQuotas,
    });
  figures.push(s.calls);
  if (f.reporte) figures.push(s.report);
  return (
    <Section name="como-funciona" id="como-funciona" className="bg-[#14102B] py-24 text-white">
      <div className={WRAP}>
        <Eyebrow dark>{s.eyebrow}</Eyebrow>
        <H2 className="max-w-[820px]">{s.title}</H2>
        <div className="mt-12 flex flex-wrap items-stretch gap-[18px]">
          {steps.map((st, i) => (
            <div key={st.title} className="contents">
              {i > 0 && <Arrow />}
              <div className="flex flex-[1_1_200px] flex-col gap-3 rounded-[22px] bg-[#221C45] p-6">
                <div
                  className="flex h-[60px] w-[60px] items-center justify-center rounded-[18px]"
                  style={{ background: STEP_ICONS[i]![1] }}
                >
                  <Icon name={STEP_ICONS[i]![0]} size={32} stroke="#fff" />
                </div>
                <div className={`${DISPLAY} text-[19px] font-bold`}>{st.title}</div>
                <div className="text-[15px] leading-[1.55] text-[#C9C5E0]">{st.text}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-10 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-[18px]">
          {figures.map((fig) => (
            <div
              key={fig.text}
              className="flex items-center gap-[14px] rounded-[18px] border border-[#3A3260] p-5"
            >
              <div className={`${DISPLAY} text-[30px] font-extrabold text-[#FFD84D]`}>{fig.value}</div>
              <div className="text-[14px] leading-[1.45] text-[#C9C5E0]">{fig.text}</div>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}
