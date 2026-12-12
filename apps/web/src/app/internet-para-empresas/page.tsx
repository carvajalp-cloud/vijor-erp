import type { Metadata } from "next";
import Link from "next/link";

import { HomeShell, PageHead, homeCtx } from "@/components/home/home-shell";
import { DISPLAY, Section, WaIcon } from "@/components/home/home-ui";
import { JsonLd } from "@/components/json-ld";
import { fill, usd } from "@/lib/home";
import { faqJsonLd, pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

const s = t.home2027.pages.internetEmpresas;

export const metadata: Metadata = pageMetadata("/internet-para-empresas", s.metaTitle, s.metaDescription);
export const revalidate = 300;

/**
 * Landing page for "internet para empresas / empresarial / dedicado / simétrico / IP fija" searches (phase 12 SEO).
 * Internet Vijor has no list price (catalogo `costo_mas_margen`): it is quoted, never priced here; the only price shown
 * is the backup service's, from catalogo. Never names a carrier, never states speeds or an SLA.
 */
export default async function InternetParaEmpresasPage() {
  const ctx = await homeCtx();
  const backup = ctx.p.respaldo;
  return (
    <HomeShell ctx={ctx}>
      <PageHead title={s.title} text={s.text} />
      <Section name="internet-empresas" className="py-16">
        <div className="mx-auto max-w-[880px] px-6">
          <a
            href={ctx.waGeneral}
            data-cta="diagnostico"
            className="inline-flex min-h-12 items-center gap-2 rounded-full bg-[#25D366] px-6 text-[17px] font-bold text-[#0B2B17] no-underline hover:bg-[#1EBE5A]"
          >
            <WaIcon /> {s.cta}
          </a>
          <p className="mb-0 mt-2 text-[14px] text-[#55506F]">{s.ctaNote}</p>
          {s.sections.map((sec, n) => (
            <div key={sec.title} className="mt-12">
              <h2 className={`${DISPLAY} m-0 text-[clamp(24px,4.5vw,32px)] font-extrabold leading-[1.15]`}>{sec.title}</h2>
              <p className="mb-0 mt-4 text-[17px] leading-[1.65] text-[#3D3857]">{sec.text}</p>
              {sec.bullets.length > 0 && (
                <ul className="mb-0 mt-4 flex flex-col gap-2 pl-5 text-[17px] leading-[1.6] text-[#3D3857]">
                  {sec.bullets.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              )}
              {n === 3 && backup && (
                <p className="mb-0 mt-3 text-[15px] font-semibold text-[#30098B]">{fill(s.backupPrice, { price: usd(backup) })}</p>
              )}
            </div>
          ))}
          <div className="mt-12 rounded-[22px] border border-[#E6E3F3] bg-[#F6F5FC] p-6">
            <p className="m-0 text-[17px] font-extrabold">{s.guidesTitle}</p>
            <ul className="mb-0 mt-3 flex flex-col gap-1 pl-5">
              {s.guides.map((g) => (
                <li key={g.href}>
                  <Link href={g.href} className="inline-flex min-h-11 items-center text-[#2E5BFF] hover:text-[#30098B]">
                    {g.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>
      <Section name="preguntas" className="bg-[#F6F5FC] py-20">
        <div className="mx-auto max-w-[880px] px-6">
          <h2 className={`m-0 text-center text-[clamp(26px,5vw,36px)] font-extrabold leading-[1.1]`}>{s.faqTitle}</h2>
          <div className="mt-8 flex flex-col gap-[14px]">
            {s.faq.map((i) => (
              <details key={i.q} className="rounded-2xl border border-[#E6E3F3] bg-white px-6">
                <summary className="cursor-pointer py-5 text-[18px] font-bold">{i.q}</summary>
                <p className="-mt-[10px] mb-0 pb-5 leading-[1.6] text-[#55506F]">{i.a}</p>
              </details>
            ))}
          </div>
        </div>
      </Section>
      <JsonLd data={faqJsonLd(s.faq)} />
    </HomeShell>
  );
}
