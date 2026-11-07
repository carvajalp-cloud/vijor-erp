import { Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PageIntro } from "@/components/page-intro";
import { QuoteAccept } from "@/components/quote-accept";
import { formatDay, money } from "@/lib/format";
import { t } from "@/lib/t";
import { ventas } from "@/lib/ventas";

export const metadata: Metadata = { title: t.quote.metaTitle, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function QuotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string }> }) {
  const { id } = await params;
  const { token } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id) || !token || !/^[0-9a-f]{48}$/.test(token)) notFound();
  const result = await ventas.quotePublic(id, token);
  const q = t.quote;
  if (!result.ok) {
    return (
      <Container className="max-w-2xl py-24 text-center">
        <p className="text-muted">{q.notFound}</p>
      </Container>
    );
  }
  const quote = result.data;
  const pdfHref = `/api/cotizaciones/${id}?token=${token}&accion=pdf`;

  return (
    <>
      <PageIntro title={q.title.replace("{{number}}", quote.number)} text={`${q.for}: ${quote.company ?? quote.contactName}`}>
        <p className="mt-2 text-sm text-muted">{q.validUntil.replace("{{date}}", formatDay(quote.validUntil))}</p>
      </PageIntro>
      <Section>
        <Container className="max-w-3xl">
          <table className="w-full text-sm" data-testid="quote-lines">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th className="py-2">{q.line}</th>
                <th className="py-2 text-right">{q.qty}</th>
                <th className="py-2 text-right">{q.total}</th>
              </tr>
            </thead>
            <tbody>
              {quote.lines.map((l, i) => (
                <tr key={i} className="border-b border-line">
                  <td className="py-3">
                    {l.description}
                    <span className="block text-xs text-muted">{l.recurring ? q.monthly : q.oneTime}</span>
                  </td>
                  <td className="py-3 text-right">{l.qty}</td>
                  <td className="py-3 text-right">{money(l.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="mt-6 ml-auto max-w-sm space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-muted">{q.subtotal}</dt><dd>{money(quote.subtotal)}</dd></div>
            {Number(quote.discount) > 0 ? <div className="flex justify-between"><dt className="text-muted">{q.discount}</dt><dd>−{money(quote.discount)}</dd></div> : null}
            <div className="flex justify-between"><dt className="text-muted">{q.itbms}</dt><dd>{money(quote.itbms)}</dd></div>
            <div className="flex justify-between border-t border-line pt-2 text-base font-bold text-brand-dark"><dt>{q.firstPayment}</dt><dd>{money(quote.total)}</dd></div>
            <div className="flex justify-between text-base font-semibold"><dt>{q.monthlyTotal}</dt><dd data-testid="quote-monthly">{money(quote.monthlyTotal)}</dd></div>
          </dl>
          {quote.promoApplied ? <p className="mt-4 text-sm text-muted">{q.promo}</p> : null}
          {quote.hasPdf ? (
            <a href={pdfHref} target="_blank" rel="noopener" className={buttonClasses("secondary", "md", "mt-6")}>
              {q.pdf}
            </a>
          ) : null}
        </Container>
      </Section>
      <Section className="bg-slate-50" id="aceptar">
        <Container className="max-w-3xl">
          {quote.status === "enviada" ? (
            <>
              <h2 className="text-2xl font-bold text-ink sm:text-3xl">{q.acceptTitle}</h2>
              <p className="mt-2 leading-7 text-muted">{q.acceptText}</p>
              <div className="mt-8">
                <QuoteAccept id={id} token={token} defaultCompany={quote.company ?? ""} />
              </div>
            </>
          ) : quote.status === "aceptada" && quote.contract ? (
            <>
              <p className="text-lg text-ink">{q.accepted}</p>
              <Link href={`/firma/${quote.contract.id}?token=${quote.contract.token}`} className={buttonClasses("primary", "lg", "mt-6")} data-testid="go-sign">
                {q.goSign}
              </Link>
            </>
          ) : (
            <p className="text-muted">{q.expired}</p>
          )}
        </Container>
      </Section>
    </>
  );
}
