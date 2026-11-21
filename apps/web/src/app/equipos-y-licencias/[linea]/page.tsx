import { Card, Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { LeadForm } from "@/components/lead-form";
import { MAP_FOCUS, OfficeMap } from "@/components/office-map";
import { PageIntro } from "@/components/page-intro";
import { getProducts } from "@/lib/catalogo";
import { BASE_PATH, LINES, isLine, lineCopy, lineOf, linePath, productPath } from "@/lib/equipment";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const revalidate = 300;
export const dynamicParams = false;
export function generateStaticParams() {
  return LINES.map((linea) => ({ linea }));
}

export async function generateMetadata({ params }: { params: Promise<{ linea: string }> }): Promise<Metadata> {
  const { linea } = await params;
  if (!isLine(linea)) return {};
  const line = lineCopy(linea);
  return pageMetadata(linePath(linea), line.metaTitle, line.metaDescription);
}

export default async function LinePage({ params }: { params: Promise<{ linea: string }> }) {
  const { linea } = await params;
  if (!isLine(linea)) notFound();
  const e = t.equipment;
  const line = lineCopy(linea);
  const products = (await getProducts()).filter((p) => p.active && lineOf(p) === linea);
  const compare = "compare" in line ? line.compare : null;
  return (
    <>
      <PageIntro title={line.title} text={line.summary} crumbs={[{ name: e.title, path: BASE_PATH }, { name: line.title, path: linePath(linea) }]} art={<OfficeMap lit={MAP_FOCUS[linea]} label={`Mapa de la oficina con ${line.short} resaltado.`} />}>
        <p className="mt-4 max-w-3xl text-lg font-semibold leading-8 text-brand-dark">{line.hook}</p>
      </PageIntro>
      <Section>
        <Container className="max-w-3xl">
          {line.body.map((p) => (
            <p key={p} className="mt-4 leading-8 text-muted">
              {p}
            </p>
          ))}
          {line.brands.length > 0 ? (
            <p className="mt-6 text-sm text-muted">
              {e.brandsLabel}: <strong className="text-ink">{line.brands.join(", ")}</strong>.
            </p>
          ) : null}
          {compare ? (
            <div className="mt-10">
              <h2 className="text-2xl font-bold text-ink">{compare.title}</h2>
              <div className="mt-4 overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-ink">
                    <tr>
                      <th scope="col" className="p-3 font-semibold">
                        <span className="sr-only">Característica</span>
                      </th>
                      {compare.columns.map((c) => (
                        <th key={c} scope="col" className="p-3 font-semibold">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {compare.rows.map((r) => (
                      <tr key={r.label}>
                        <th scope="row" className="p-3 font-normal text-muted">
                          {r.label}
                        </th>
                        {r.values.map((v, i) => (
                          <td key={`${r.label}-${i}`} className="p-3 text-ink">
                            {v}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-muted">{compare.note}</p>
            </div>
          ) : null}
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <a href="#cotizacion" className={buttonClasses("primary")}>
              {e.quoteCta}
            </a>
            {line.addToPlan ? (
              <Link href="/soporte-ti" className={buttonClasses("secondary")}>
                {e.addToPlan}
              </Link>
            ) : null}
          </div>
        </Container>
      </Section>
      {products.length > 0 ? (
        <Section className="pt-0">
          <Container>
            <h2 className="text-2xl font-bold text-ink">{e.productsTitle}</h2>
            <ul className="mt-6 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {products.map((p) => (
                <li key={p.slug}>
                  <Card className="flex h-full flex-col">
                    <h3 className="text-lg font-bold text-ink">
                      <Link href={productPath(p)} className="hover:text-brand">
                        {p.name}
                      </Link>
                    </h3>
                    <p className="mt-2 flex-1 leading-7 text-muted">{p.summary}</p>
                    <Link href={`${productPath(p)}#cotizacion`} className="mt-4 font-semibold text-brand hover:underline">
                      {t.common.requestQuote} →
                    </Link>
                  </Card>
                </li>
              ))}
            </ul>
          </Container>
        </Section>
      ) : null}
      <Section className="bg-slate-50" id="cotizacion">
        <Container className="max-w-3xl">
          <h2 className="text-2xl font-bold text-ink sm:text-3xl">{e.quoteCta}</h2>
          <div className="mt-8">
            <LeadForm kind="cotizacion" context={{ productSlug: linea }} showMessage showUsers successText={t.catalog.quote.success} submitLabel={t.common.requestQuote} />
          </div>
        </Container>
      </Section>
    </>
  );
}
