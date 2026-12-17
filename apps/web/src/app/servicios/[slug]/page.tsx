import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { HomeShell, homeCtx } from "@/components/home/home-shell";
import { DISPLAY, Eyebrow, WRAP } from "@/components/home/home-ui";
import { JsonLd } from "@/components/json-ld";
import { flagOn } from "@/components/promise";
import { getServices } from "@/lib/catalogo";
import { FICHA_SLUGS, SERVERS_SLUG, type FichaFlags, commonConditions, pdfAvailable, serverConditions, shownItem, shownServers } from "@/lib/fichas";
import { usd, waLink } from "@/lib/home";
import { pageMetadata, serviceJsonLd } from "@/lib/seo";
import { t } from "@/lib/t";

const L = t.fichas.labels;

export const dynamicParams = false;

export function generateStaticParams() {
  return FICHA_SLUGS.map((slug) => ({ slug }));
}

function copyOf(slug: string): { name: string; tagline: string } | null {
  if (slug === SERVERS_SLUG) return { name: t.fichas.servers.name, tagline: t.fichas.servers.tagline };
  const it = t.fichas.items.find((i) => i.slug === slug);
  return it ? { name: it.name, tagline: it.tagline } : null;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const c = copyOf(slug);
  if (!c) return {};
  const name = (await flagOn("asistente_whatsapp_24_7")) ? c.name : c.name.replace(/\s*24\/7/g, "");
  return pageMetadata(`/servicios/${slug}`, L.metaTitle.replace("{name}", name), c.tagline.slice(0, 158));
}

async function flags(): Promise<FichaFlags> {
  const [asistente, reporte, garantia, cuotas, servidoresTiempos] = await Promise.all([
    flagOn("asistente_whatsapp_24_7"),
    flagOn("reporte_mensual_automatico"),
    flagOn("garantia_30_dias"),
    flagOn("instalacion_3_cuotas"),
    flagOn("servidores_tiempos"),
  ]);
  return { asistente, reporte, garantia, cuotas, servidoresTiempos };
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className={`${DISPLAY} mb-5 text-[26px] font-extrabold text-[#14102B]`}>{title}</h2>
      {children}
    </section>
  );
}

function Bullets({ items, tone = "ok" }: { items: readonly string[]; tone?: "ok" | "no" }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0 text-[16px] leading-[1.55] text-[#2B2645]">
      {items.map((x) => (
        <li key={x} className="flex items-start gap-3">
          <span aria-hidden="true" className={`mt-[3px] flex h-[22px] flex-[0_0_22px] items-center justify-center rounded-full text-[12px] font-extrabold ${tone === "ok" ? "bg-[#EEFBF3] text-[#178A4C]" : "bg-[#FFF1F1] text-[#C23A3A]"}`}>
            {tone === "ok" ? "✓" : "✕"}
          </span>
          <span>{x}</span>
        </li>
      ))}
    </ul>
  );
}

function Actions({ plan, name, slug, pdf, wa }: { plan: string; name: string; slug: string; pdf: boolean; wa: string }) {
  return (
    <div className="mt-8 flex flex-wrap gap-3">
      <a href={`/cotizar?plan=${plan}`} className="inline-flex min-h-12 items-center rounded-full bg-[#2E5BFF] px-6 font-bold text-white no-underline hover:bg-[#30098B]">
        {L.cta}
      </a>
      <a href={waLink(wa, L.waText.replace("{name}", name))} className="inline-flex min-h-12 items-center rounded-full border border-[#E6E3F3] bg-white px-6 font-bold text-[#14102B] no-underline">
        {L.whatsapp}
      </a>
      {pdf ? (
        <a href={`/fichas/${slug}.pdf`} className="inline-flex min-h-12 items-center rounded-full border border-[#E6E3F3] bg-white px-6 font-bold text-[#14102B] no-underline" download>
          {L.pdf}
        </a>
      ) : null}
    </div>
  );
}

function Head({ name, tagline, price, unit }: { name: string; tagline: string; price: string; unit: string }) {
  return (
    <>
      <Eyebrow>{L.eyebrow}</Eyebrow>
      <h1 className={`${DISPLAY} m-0 mt-2 text-[clamp(34px,5vw,52px)] font-extrabold leading-[1.05] text-[#14102B]`}>{name}</h1>
      <p className="mb-0 mt-4 max-w-[760px] text-[19px] leading-[1.6] text-[#55506F]">{tagline}</p>
      <p className="mb-0 mt-6 inline-block rounded-2xl bg-[#F3F5FF] px-5 py-3">
        <span className={`${DISPLAY} text-[30px] font-extrabold text-[#30098B]`}>{price}</span> <span className="font-semibold text-[#55506F]">{unit}</span>
      </p>
    </>
  );
}

export default async function FichaPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [ctx, services, f] = await Promise.all([homeCtx(), getServices(), flags()]);
  const price = (code: string) => services.find((s) => s.code === code && s.active)?.price ?? null;

  if (slug === SERVERS_SLUG) {
    const s = shownServers(t.fichas.servers, f);
    const prices = s.plans.map((p) => price(p.code));
    const from = prices.filter((p): p is string => !!p).sort((a, b) => Number(a) - Number(b))[0] ?? null;
    const cond = serverConditions(price(s.installationCode));
    return (
      <HomeShell ctx={ctx}>
        {from ? <JsonLd data={serviceJsonLd({ name: s.name, path: `/servicios/${slug}`, description: s.tagline, price: from, unit: "servidor al mes" })} /> : null}
        <article className={`${WRAP} py-16`}>
          <Head name={s.name} tagline={s.tagline} price={from ? usd(from) : L.quoted} unit={from ? (s.plans[0]?.unit ?? "") : ""} />
          <p className="mt-5 rounded-2xl border border-[#D7F0E1] bg-[#EEFBF3] px-5 py-4 font-semibold text-[#14532D]">
            {L.offer}: {s.offer}
          </p>
          <Actions plan={s.plan} name={s.name} slug={slug} pdf={pdfAvailable(slug, f)} wa={ctx.wa} />
          <Block title={L.plans}>
            <div className="grid gap-5 md:grid-cols-3">
              {s.plans.map((p, n) => (
                <div key={p.code} className={`rounded-3xl border p-6 ${p.recommended ? "border-[#2E5BFF] shadow-[0_16px_36px_rgba(46,91,255,.15)]" : "border-[#E6E3F3]"}`}>
                  {p.recommended ? <span className="mb-3 inline-block rounded-full bg-[#2E5BFF] px-3 py-1 text-[12px] font-bold text-white">{L.recommended}</span> : null}
                  <h3 className="m-0 text-[22px] font-extrabold">{p.name}</h3>
                  <p className="mb-4 mt-2">
                    <span className={`${DISPLAY} text-[26px] font-extrabold text-[#30098B]`}>{prices[n] ? usd(prices[n]) : L.quoted}</span> <span className="text-[#55506F]">{p.unit}</span>
                  </p>
                  <Bullets items={p.includes} />
                </div>
              ))}
            </div>
          </Block>
          {s.showTimes ? (
            <Block title={L.times}>
              <div className="overflow-x-auto rounded-2xl border border-[#E6E3F3]">
                <table className="w-full border-collapse text-left text-[15px]">
                  <thead className="bg-[#FAFAFE]">
                    <tr>
                      <th className="p-3">{L.timesKind}</th>
                      <th className="p-3">{L.timesNotice}</th>
                      <th className="p-3">{L.timesFix}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.times.map((r) => (
                      <tr key={r.kind} className="border-t border-[#E6E3F3]">
                        <td className="p-3 font-semibold">{r.kind}</td>
                        <td className="p-3">{r.notice}</td>
                        <td className="p-3">{r.fix}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Block>
          ) : null}
          <Block title={L.systems}>
            <div className="grid gap-5 md:grid-cols-2">
              <Bullets items={s.systems.windows} />
              <Bullets items={s.systems.linux} />
            </div>
          </Block>
          <Block title={L.requirements}>
            <Bullets items={s.requirements} />
          </Block>
          <Block title={L.excludes}>
            <Bullets items={s.excludes} tone="no" />
          </Block>
          {cond ? (
            <Block title={L.conditions}>
              <p className="m-0 text-[16px] leading-[1.6] text-[#55506F]">{cond}</p>
            </Block>
          ) : null}
          <Actions plan={s.plan} name={s.name} slug={slug} pdf={pdfAvailable(slug, f)} wa={ctx.wa} />
        </article>
      </HomeShell>
    );
  }

  const raw = t.fichas.items.find((i) => i.slug === slug);
  if (!raw) notFound();
  const it = shownItem(raw, f);
  const amount = price(it.code);
  const cond = commonConditions(price("instalacion"), f);
  return (
    <HomeShell ctx={ctx}>
      {amount && Number(amount) > 0 ? <JsonLd data={serviceJsonLd({ name: it.name, path: `/servicios/${slug}`, description: it.tagline, price: amount, unit: it.unit })} /> : null}
      <article className={`${WRAP} py-16`}>
        <Head name={it.name} tagline={it.tagline} price={amount && Number(amount) > 0 ? usd(amount) : L.quoted} unit={it.unit} />
        <Actions plan={it.plan} name={it.name} slug={slug} pdf={pdfAvailable(slug, f)} wa={ctx.wa} />
        <Block title={L.how}>
          <ol className="m-0 grid list-none gap-4 p-0 md:grid-cols-2">
            {it.steps.map((s, n) => (
              <li key={s.title} className="rounded-2xl border border-[#E6E3F3] bg-white p-5">
                <p className="m-0 text-[13px] font-bold uppercase tracking-[1px] text-[#2E5BFF]">
                  {n + 1}. {s.who}
                </p>
                <h3 className="mb-0 mt-2 text-[20px] font-extrabold">{s.title}</h3>
                <p className="mb-0 mt-2 leading-[1.55] text-[#55506F]">{s.text}</p>
              </li>
            ))}
          </ol>
        </Block>
        <Block title={L.includes}>
          <div className="grid gap-4 md:grid-cols-2">
            {it.includes.map((i) => (
              <div key={i.title} className="rounded-2xl bg-[#F3F5FF] p-5">
                <h3 className="m-0 text-[18px] font-extrabold text-[#14102B]">{i.title}</h3>
                <p className="mb-0 mt-2 leading-[1.55] text-[#55506F]">{i.text}</p>
              </div>
            ))}
          </div>
        </Block>
        <Block title={L.whoTitle}>
          <dl className="m-0 grid gap-4 md:grid-cols-3">
            {it.who.map((w, n) => (
              <div key={w} className="rounded-2xl border border-[#E6E3F3] p-5">
                <dt className="font-extrabold text-[#30098B]">{L.who[n]}</dt>
                <dd className="m-0 mt-2 leading-[1.55] text-[#2B2645]">{w}</dd>
              </div>
            ))}
          </dl>
        </Block>
        <Block title={L.requirements}>
          <Bullets items={it.requirements} />
        </Block>
        <Block title={L.excludes}>
          <Bullets items={it.excludes} tone="no" />
        </Block>
        <Block title={L.note}>
          <p className="m-0 rounded-2xl bg-[#FFF8E6] p-5 leading-[1.6] text-[#5C4A12]">{it.note}</p>
        </Block>
        {cond ? (
          <Block title={L.conditions}>
            <p className="m-0 text-[16px] leading-[1.6] text-[#55506F]">{cond}</p>
          </Block>
        ) : null}
        <Actions plan={it.plan} name={it.name} slug={slug} pdf={pdfAvailable(slug, f)} wa={ctx.wa} />
      </article>
    </HomeShell>
  );
}
