import Image, { getImageProps } from "next/image";
import Link from "next/link";

import { DISPLAY, Eyebrow, H2, type HomeCtx, Icon, Section, WRAP } from "./home-ui";
import { MailQuote } from "./mail-quote";
import { type RubroView, RubroSelector } from "./rubro-selector";

import {
  CONTRACT_MONTHS,
  EQUIPMENT_REPLACEMENT,
  GUARANTEE_DAYS,
  INSTALLMENTS,
  LATE_PAYMENT_DAYS,
  NEGOCIO_SEGURO_USERS,
  NOTICE_DAYS,
  fill,
  firstYear,
  installment,
  negocioSeguro,
  times,
  usd,
  waLink,
} from "@/lib/home";
import { t } from "@/lib/t";

const h = t.home2027;

export function Rubros({ ctx }: { ctx: HomeCtx }) {
  const s = h.rubros;
  const items: RubroView[] = s.items.map((r) => ({
    key: r.key,
    name: r.name,
    head: r.head,
    who: r.who,
    imageAlt: r.imageAlt,
    pains: r.pains,
    // a solution that names the 24/7 assistant shows its neutral text while asistente_whatsapp_24_7 is OFF
    sols: r.sols.map((sol) => {
      const x = sol as { t: string; d: string; alt?: string; dAlt?: string };
      return ctx.f.asistente || !x.alt ? { t: x.t, d: x.d } : { t: x.alt, d: x.dAlt ?? x.d };
    }),
    wa: waLink(ctx.wa, fill(h.wa.rubro, { rubro: r.name.toLowerCase() })),
  }));
  return (
    <Section name="rubros" id="rubros" className="bg-[#F6F5FC] py-24">
      <div className={WRAP}>
        <Eyebrow>{s.eyebrow}</Eyebrow>
        <H2>{s.title}</H2>
        <RubroSelector
          items={items}
          labels={{ groupLabel: s.groupLabel, painsTitle: s.painsTitle, solsTitle: s.solsTitle, cta: s.cta }}
        />
      </div>
    </Section>
  );
}

export function Videos() {
  const s = h.videos;
  return (
    <Section name="videos" id="videos" className="py-24">
      <div className={WRAP}>
        <Eyebrow>{s.eyebrow}</Eyebrow>
        <H2>{s.title}</H2>
        <div className="mt-10 grid grid-cols-[repeat(auto-fit,minmax(240px,320px))] justify-center gap-7">
          {s.items.map((v) => (
            <div key={v.src}>
              <video
                src={v.src}
                poster={
                  getImageProps({ src: v.poster, alt: "", width: 640, height: 1138, quality: 70 }).props.src
                }
                controls
                playsInline
                preload="none"
                aria-label={v.label}
                className="block aspect-[9/16] w-full rounded-3xl bg-[#14102B] object-cover shadow-[0_20px_44px_rgba(20,16,43,.2)]"
              />
              <h3 className="mb-0 mt-4 text-[21px]">{v.title}</h3>
              <p className="mb-0 mt-[6px] leading-[1.55] text-[#55506F]">{v.text}</p>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}

const CTA_OUTLINE =
  "mt-[26px] box-border block min-h-[50px] rounded-full border-2 border-[#2E5BFF] p-[14px] text-center font-extrabold text-[#2E5BFF] no-underline hover:text-[#30098B]";

export function Pricing({ ctx }: { ctx: HomeCtx }) {
  const s = h.pricing;
  const { p, f } = ctx;
  const seguro = negocioSeguro(p);
  const quota = p.instalacion ? usd(installment(p.instalacion)) : "";
  const install = p.instalacion ? usd(p.instalacion) : "";
  const year = firstYear(p, f.bono);
  return (
    <Section name="precios" id="precios" className="bg-[#F6F5FC] py-24">
      <div className={WRAP}>
        <Eyebrow>{s.eyebrow}</Eyebrow>
        <H2>{s.title}</H2>
        {install && <p className="mb-0 mt-3 text-[17px] text-[#55506F]">{fill(s.lead, { install })}</p>}
        <div className="mt-11 grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] items-stretch gap-[22px]">
          {p.vigilado && (
            <div
              data-package="vigilado"
              className="flex flex-col rounded-[26px] border border-[#E6E3F3] bg-white p-8"
            >
              <h3 className="m-0 text-[24px]">{s.vigilado.title}</h3>
              <p className="mb-0 mt-[6px] text-[#55506F]">{s.vigilado.text}</p>
              <div className={`${DISPLAY} mt-5 text-[50px] font-extrabold leading-none`}>
                {usd(p.vigilado)}
                <span className="text-[17px] font-semibold text-[#55506F]">{h.money.perMonth}</span>
              </div>
              <ul className="mb-0 mt-[22px] flex flex-1 list-none flex-col gap-[10px] p-0 text-[#3A3558]">
                {[...s.vigilado.items, ...(f.reporte ? [s.vigilado.report] : [])].map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
              <a href={ctx.waGeneral} className={CTA_OUTLINE}>
                {s.vigilado.cta}
              </a>
              <MailQuote plan="vigilado" />
            </div>
          )}
          {seguro && (
            <div
              data-package="negocio-seguro"
              className="flex flex-col rounded-[26px] bg-[#30098B] p-8 text-white shadow-[0_30px_60px_rgba(48,9,139,.3)]"
              style={{ backgroundImage: "linear-gradient(160deg,#30098B,#2A2FC9)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="m-0 text-[24px]">{s.seguro.title}</h3>
                <span className="rounded-full bg-[#FFD84D] px-[10px] py-[5px] text-[12px] font-extrabold text-[#2A1A00]">
                  {s.badge}
                </span>
              </div>
              <p className="mb-0 mt-[6px] text-[#DCE3FF]">
                {fill(f.asistente ? s.seguro.text : s.seguro.textNoAssistant, {
                  users: NEGOCIO_SEGURO_USERS,
                })}
              </p>
              <div className={`${DISPLAY} mt-5 text-[50px] font-extrabold leading-none`}>
                {usd(seguro)}
                <span className="text-[17px] font-semibold text-[#DCE3FF]">{h.money.perMonth}</span>
              </div>
              <ul className="mb-0 mt-[22px] flex flex-1 list-none flex-col gap-[10px] p-0">
                {[
                  ...s.seguro.items,
                  f.asistente ? s.seguro.assistant : s.seguro.assistantAlt,
                  fill(s.seguro.users, { users: NEGOCIO_SEGURO_USERS }),
                ].map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
              <a
                href={ctx.waGeneral}
                className="mt-[26px] box-border block min-h-[50px] rounded-full bg-white p-[14px] text-center font-extrabold text-[#30098B] no-underline hover:text-[#30098B]"
              >
                {s.seguro.cta}
              </a>
              <MailQuote plan="negocio-seguro" dark />
            </div>
          )}
          {seguro && p.respaldo && (
            <div
              data-package="siempre-abierto"
              className="flex flex-col rounded-[26px] border border-[#E6E3F3] bg-white p-8"
            >
              <h3 className="m-0 text-[24px]">{s.siempre.title}</h3>
              <p className="mb-0 mt-[6px] text-[#55506F]">{s.siempre.text}</p>
              <div className={`${DISPLAY} mt-5 text-[30px] font-extrabold leading-[1.15]`}>
                {s.siempre.base}
                <br />
                <span className="text-[19px] text-[#55506F]">
                  {fill(s.siempre.extra, { price: usd(p.respaldo) })}
                </span>
              </div>
              <ul className="mb-0 mt-[22px] flex flex-1 list-none flex-col gap-[10px] p-0 text-[#3A3558]">
                {s.siempre.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
              <a href={ctx.waGeneral} className={CTA_OUTLINE}>
                {s.siempre.cta}
              </a>
              <MailQuote plan="siempre-abierto" />
            </div>
          )}
        </div>

        <div className="mt-[22px] flex flex-wrap gap-x-8 gap-y-3 rounded-[18px] border border-dashed border-[#B9B4D6] bg-white px-[22px] py-[18px] text-[15px] text-[#3A3558]">
          <span>
            <strong>{s.noteMonthly}</strong> {s.noteMonthlyText}
          </span>
          {install && (
            <span>
              <strong>{s.noteOnce}</strong>{" "}
              {f.cuotas
                ? fill(s.noteOnceText, { install, n: INSTALLMENTS, quota })
                : fill(s.noteOnceTextNoQuotas, { install })}
            </span>
          )}
          <span>
            {fill(s.noteTerms, { months: CONTRACT_MONTHS })}
            {f.garantia && (
              <>
                {" · "}
                <a href="/contrato" className="text-[#2E5BFF] hover:text-[#30098B]">
                  {fill(s.noteGuarantee, { days: GUARANTEE_DAYS })}
                </a>
              </>
            )}
            .
          </span>
        </div>
        <div className="mt-[14px] flex flex-wrap gap-[14px]">
          {year && p.vigilado && (
            <div className="flex-[1_1_340px] rounded-[18px] border border-[#E6E3F3] bg-white px-[22px] py-[18px] text-[15px] leading-[1.55] text-[#3A3558]">
              <strong>{s.firstYearTitle}</strong>{" "}
              {fill(f.bono ? s.firstYear : s.firstYearNoBono, {
                install,
                quotas: f.cuotas ? fill(s.firstYearQuotas, { n: INSTALLMENTS, quota }) : "",
                paid: CONTRACT_MONTHS - (f.bono ? 1 : 0),
                price: usd(p.vigilado),
                total: usd(year),
              })}
            </div>
          )}
          {p.vigilado && (
            <div className="flex-[1_1_340px] rounded-[18px] border border-[#E6E3F3] bg-white px-[22px] py-[18px] text-[15px] leading-[1.55] text-[#3A3558]">
              <strong>{s.sitesTitle}</strong>{" "}
              {fill(f.reporte ? s.sites : s.sitesNoReport, { two: usd(times(p.vigilado, 2)) })}
            </div>
          )}
        </div>

        {f.reporte && (
          <div
            data-promise="reporte"
            className="mt-10 flex flex-wrap items-center gap-10 rounded-[30px] bg-[#14102B] p-11 text-white"
          >
            <div className="min-w-0 flex-[1_1_380px]">
              <h3 className="m-0 text-[32px] leading-[1.15]">{s.reportTitle}</h3>
              <p className="mb-0 mt-[14px] text-[17px] leading-[1.6] text-[#C9C5E0]">{s.reportText}</p>
            </div>
            <div className="min-w-0 flex-[1_1_360px] rounded-[20px] bg-white p-6 text-[#14102B]">
              <div className="flex items-center justify-between">
                <div className="font-extrabold">{s.reportCard}</div>
                <div className="text-[12px] text-[#6B6785]">{s.reportExample}</div>
              </div>
              <div className="mt-[14px] flex flex-col gap-[10px] text-[15px]">
                {s.reportRows.map((r, i) => {
                  const last = i === s.reportRows.length - 1;
                  return (
                    <div
                      key={r.label}
                      className={`flex justify-between ${last ? "" : "border-b border-[#F0EEF7] pb-2"}`}
                    >
                      <span>{r.label}</span>
                      <strong className={last ? "text-[#2E5BFF]" : ""}>{r.value}</strong>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}

export function Contract({ ctx }: { ctx: HomeCtx }) {
  const s = h.contract;
  const { p, f } = ctx;
  const install = p.instalacion ? usd(p.instalacion) : "";
  const quota = p.instalacion ? usd(installment(p.instalacion)) : "";
  const terms = [
    {
      title: s.terms.plazo.title,
      text: fill(s.terms.plazo.text, { months: CONTRACT_MONTHS, notice: NOTICE_DAYS }),
    },
    { title: s.terms.pagos.title, text: fill(s.terms.pagos.text, { late: LATE_PAYMENT_DAYS }) },
    ...(install
      ? [
          {
            title: s.terms.instalacion.title,
            text: fill(f.cuotas ? s.terms.instalacion.text : s.terms.instalacion.textNoQuotas, {
              install,
              n: INSTALLMENTS,
              quota,
            }),
          },
        ]
      : []),
    {
      title: fill(s.terms.cancelar.title, { months: CONTRACT_MONTHS }),
      text: f.bono ? s.terms.cancelar.text : s.terms.cancelar.textNoBono,
    },
    ...(install ? [{ title: s.terms.mudanza.title, text: fill(s.terms.mudanza.text, { install }) }] : []),
    {
      title: s.terms.equipo.title,
      text: fill(s.terms.equipo.text, { equipment: usd(EQUIPMENT_REPLACEMENT) }),
    },
  ];
  return (
    <Section name="contrato" id="contrato" className="py-24">
      <div className={WRAP}>
        <Eyebrow>{s.eyebrow}</Eyebrow>
        <H2 className="max-w-[820px]">{s.title}</H2>
        {f.garantia && (
          <div
            data-promise="garantia"
            className="mt-7 flex flex-wrap items-center gap-[18px] rounded-3xl border-2 border-[#15803D] bg-[#EEFBF3] px-7 py-6"
          >
            <div className="flex h-14 w-14 flex-none items-center justify-center rounded-2xl bg-[#15803D]">
              <Icon name="garantia" size={30} stroke="#fff" width={2.2} />
            </div>
            <div className="min-w-0 flex-[1_1_420px]">
              <div className={`${DISPLAY} text-[22px] font-extrabold text-[#0B3B1E]`}>
                {fill(s.guaranteeTitle, { days: GUARANTEE_DAYS })}
              </div>
              <div className="mt-1 leading-[1.55] text-[#14402A]">
                {fill(s.guaranteeText, { days: GUARANTEE_DAYS })}
              </div>
            </div>
          </div>
        )}
        <div className="mt-[22px] grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-[18px]">
          {terms.map((c) => (
            <div key={c.title} className="rounded-[20px] border border-[#E6E3F3] p-6">
              <div className="text-[18px] font-extrabold">{c.title}</div>
              <p className="mb-0 mt-2 leading-[1.6] text-[#55506F]">{c.text}</p>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}

export function Bono({ ctx }: { ctx: HomeCtx }) {
  const s = h.bono;
  return (
    <Section name="bono" className="py-20">
      <div className={WRAP}>
        <div
          data-promise="bono"
          className="flex flex-wrap items-center justify-between gap-6 rounded-[30px] bg-[#FFD84D] p-11"
        >
          <div className="min-w-0 flex-[1_1_520px]">
            <p className="m-0 font-extrabold text-[#5A3E00]">{s.eyebrow}</p>
            <h2 className="mb-0 mt-2 text-[clamp(30px,6.5vw,46px)] font-extrabold leading-[1.1] text-[#2A1A00]">
              {s.title}
            </h2>
            <p className="mb-0 mt-[10px] text-[17px] text-[#4A3500]">
              {fill(s.text, { fecha: s.dateLong })}
              {ctx.f.garantia && fill(s.textGuarantee, { days: GUARANTEE_DAYS })}
            </p>
          </div>
          <a
            href={ctx.waGeneral}
            className="box-border inline-flex min-h-14 items-center rounded-full bg-[#14102B] px-7 py-[18px] text-[17px] font-extrabold text-white no-underline hover:text-white"
          >
            {s.cta}
          </a>
        </div>
      </div>
    </Section>
  );
}

/** The visible FAQ (flags applied); the same list feeds the FAQPage JSON-LD. */
export function faqItems(
  ctx: HomeCtx,
): { key: string; q: string; a: string; link?: { text: string; after: string } | undefined }[] {
  const { p, f } = ctx;
  const install = p.instalacion ? usd(p.instalacion) : "";
  const quota = p.instalacion ? usd(installment(p.instalacion)) : "";
  const out: { key: string; q: string; a: string; link?: { text: string; after: string } | undefined }[] = [];
  for (const raw of h.faq.items) {
    const i = raw as {
      key: string;
      q: string;
      a: string;
      aNoReport?: string;
      aNoQuotas?: string;
      aNoGuarantee?: string;
      link?: string;
      after?: string;
    };
    if (i.key === "asistente" && !f.asistente) continue;
    if (i.key === "instalacion" && !install) continue;
    let a = i.a;
    if (i.aNoReport && !f.reporte) a = i.aNoReport;
    if (i.aNoQuotas && !f.cuotas) a = i.aNoQuotas;
    if (i.aNoGuarantee && !f.garantia) a = i.aNoGuarantee;
    const vars = { install, quota, n: INSTALLMENTS, months: CONTRACT_MONTHS, days: GUARANTEE_DAYS };
    out.push({
      key: i.key,
      q: fill(i.q, vars),
      a: fill(a, vars),
      link: i.link ? { text: i.link, after: i.after ?? "" } : undefined,
    });
  }
  return out;
}

export function Faq({ ctx }: { ctx: HomeCtx }) {
  return (
    <Section name="preguntas" id="preguntas" className="bg-[#F6F5FC] py-24">
      <div className="mx-auto max-w-[880px] px-6">
        <h2 className="m-0 text-center text-[clamp(30px,6.5vw,46px)] font-extrabold leading-[1.1]">
          {h.faq.title}
        </h2>
        <div className="mt-10 flex flex-col gap-[14px]">
          {faqItems(ctx).map((i) => (
            <details
              key={i.key}
              data-faq={i.key}
              className="rounded-2xl border border-[#E6E3F3] bg-white px-6"
            >
              <summary className="cursor-pointer py-5 text-[18px] font-bold">{i.q}</summary>
              <p className="-mt-[10px] mb-0 pb-5 leading-[1.6] text-[#55506F]">
                {i.a}
                {i.link && (
                  <>
                    {" "}
                    <a href="/contrato" className="text-[#2E5BFF] hover:text-[#30098B]">
                      {i.link.text}
                    </a>
                    {i.link.after}
                  </>
                )}
              </p>
            </details>
          ))}
        </div>
      </div>
    </Section>
  );
}

export function FinalCta({ ctx }: { ctx: HomeCtx }) {
  const s = h.final;
  return (
    <Section name="final" className="bg-[#30098B] text-white">
      <div
        className="w-full py-24"
        style={{
          backgroundImage:
            "radial-gradient(circle at 15% 80%,rgba(46,91,255,.9),transparent 55%),linear-gradient(135deg,#30098B,#2E5BFF)",
        }}
      >
        <div className="mx-auto max-w-[900px] px-6 text-center">
          <h2 className="m-0 text-[clamp(30px,6.5vw,46px)] font-extrabold leading-[1.1]">{s.title}</h2>
          <p className="mb-0 mt-4 text-[20px] text-[#DCE3FF]">
            {ctx.p.vigilado ? fill(s.text, { price: usd(ctx.p.vigilado) }) : s.textNoPrice}
          </p>
          <a
            href={ctx.waGeneral}
            className="mt-8 box-border inline-flex min-h-[58px] items-center gap-[10px] rounded-full bg-[#15803D] px-[30px] py-[18px] text-[18px] font-extrabold text-white no-underline hover:text-white"
          >
            {fill(s.cta, { phone: h.phoneDisplay })}
          </a>
          <div className="mt-4">
            <MailQuote plan="otro" dark />
          </div>
        </div>
      </div>
    </Section>
  );
}

export function HomeFooter() {
  const s = h.footer;
  const link = "-my-2 inline-flex min-h-11 items-center align-middle text-[#C9C5E0] hover:text-white"; // 44px target, 28px of line
  return (
    <footer data-home-section="footer" className="bg-[#14102B] pb-10 pt-14 text-[#C9C5E0]">
      <div className="mx-auto flex max-w-[1200px] flex-wrap justify-between gap-10 px-6">
        <div className="flex-[1_1_280px]">
          <Image src="/img/logo-white.png" alt={h.logoAlt} width={956} height={704} className="h-16 w-auto" />
          <p className="mb-0 mt-4 text-[14px] leading-[1.6]">
            {s.concession}
            <br />
            {s.ruc}
          </p>
        </div>
        <div className="flex-[1_1_220px] text-[15px] leading-[1.9]">
          <div className="font-bold text-white">{s.contact}</div>
          <div>{fill(s.whatsapp, { phone: h.phoneDisplay })}</div>
          <div>{s.email}</div>
          <div>{s.address}</div>
        </div>
        <div className="flex-[1_1_220px] text-[15px] leading-[1.9]">
          <div className="font-bold text-white">{s.follow}</div>
          <div>
            <a href={s.instagram.href} className={link}>
              {s.instagram.label}
            </a>
          </div>
          <div>
            <a href={s.facebook.href} className={link}>
              {s.facebook.label}
            </a>
          </div>
          <div className="mt-2">
            <Link href="/terminos" className={link}>
              {s.terms}
            </Link>
            {" · "}
            <Link href="/privacidad" className={link}>
              {s.privacy}
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
