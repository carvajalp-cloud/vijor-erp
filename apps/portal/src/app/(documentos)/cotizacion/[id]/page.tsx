import { Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ExtraVisitAnswer } from "@/documentos/components/extra-visit-answer";
import { PageIntro } from "@/documentos/components/page-intro";
import { QuoteAccept } from "@/documentos/components/quote-accept";
import { QuoteQuantities } from "@/documentos/components/quote-quantities";
import { docsEnv } from "@/documentos/lib/env";
import { formatDateTime, formatDay, money } from "@/documentos/lib/format";
import { oneTimeOnly, splitRows } from "@/documentos/lib/quote-split";
import { t } from "@/documentos/lib/t";
import { type QuotePublic, ventas } from "@/documentos/lib/ventas";

export const metadata: Metadata = { title: t.quote.metaTitle, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

function Lines({ quote }: { quote: QuotePublic }) {
  const q = t.quote;
  return (
    <table className="w-full text-sm" data-testid="quote-lines">
      <thead>
        <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
          <th className="py-2">{q.line}</th>
          <th className="py-2 text-right">{q.qty}</th>
          <th className="py-2 text-right">{q.unitPrice}</th>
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
            <td className="py-3 text-right">{money(l.unitPrice)}</td>
            <td className="py-3 text-right">{money(l.lineTotal)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A3: «Resumen de pagos» — the one-time and the monthly parts apart, each with its ITBMS (amounts from ventas). */
function Split({ quote }: { quote: QuotePublic }) {
  const q = t.quote;
  const rows = splitRows(quote);
  if (rows.length === 0) return null;
  return (
    <div className="mt-8" data-testid="quote-split">
      <h2 className="text-lg font-bold text-ink">{q.splitTitle}</h2>
      <div className="mt-3 space-y-3">
        {rows.map((r) => (
          <dl key={r.key} className="rounded-xl border border-line p-4 text-sm" data-testid={`quote-split-${r.key}`}>
            <dt className="text-base font-semibold text-ink">{r.key === "unico" ? q.splitOneTime : q.splitMonthly}</dt>
            <dd className="mt-2 space-y-1">
              <div className="flex justify-between"><span className="text-muted">{q.beforeTax}</span><span>{money(r.subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-muted">{q.taxShort}</span><span>{money(r.itbms)}</span></div>
              <div className="flex justify-between font-bold text-brand-dark"><span>{q.withTax}</span><span>{money(r.total)}</span></div>
            </dd>
          </dl>
        ))}
      </div>
    </div>
  );
}

/** A4 (Phase 9): a 2027 services proposal — monthly block, one-time block, never mixed; the formulas in sight. */
function ServicesBlocks({ s }: { s: NonNullable<QuotePublic["services"]> }) {
  const q = t.quote.services;
  const usd = (a: string) => `US${money(a)}`;
  const block = (type: "mrc" | "nrc") => {
    const b = s[type];
    const lines = s.lines.filter((l) => l.chargeType === type);
    if (lines.length === 0) return null;
    return (
      <div className="rounded-xl border border-line p-4 text-sm" data-testid={`services-${type}`}>
        <h2 className="text-base font-bold text-ink">{type === "mrc" ? q.mrc : q.nrc}</h2>
        <ul className="mt-2 space-y-1">
          {lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-4">
              <span>
                {l.description}
                <span className="block text-xs text-muted">{l.qty} × {usd(l.unitPrice)}</span>
              </span>
              <span>{usd(l.lineTotal)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-3 space-y-1 border-t border-line pt-2">
          <div className="flex justify-between"><dt className="text-muted">{t.quote.subtotal}</dt><dd>{usd(b.subtotal)}</dd></div>
          {Number(b.discount) > 0 ? <div className="flex justify-between"><dt className="text-muted">{q.discount}</dt><dd>−{usd(b.discount)}</dd></div> : null}
          <div className="flex justify-between"><dt className="text-muted">{t.quote.itbms}</dt><dd>{usd(b.itbms)}</dd></div>
          <div className="flex justify-between font-bold text-brand-dark"><dt>{t.quote.total}</dt><dd>{(type === "mrc" ? q.perMonth : q.once).replace("{{amount}}", usd(b.total))}</dd></div>
        </dl>
      </div>
    );
  };
  return (
    <div className="space-y-4" data-testid="quote-services">
      {s.usesOwnInternet ? <p className="inline-block rounded-full bg-brand px-3 py-1 text-sm font-semibold text-white">{q.ownInternet}</p> : null}
      {block("mrc")}
      {block("nrc")}
      <div className="rounded-xl border-2 border-brand p-4 text-sm" data-testid="services-formulas">
        <p><strong>{q.firstPayment}:</strong> {usd(s.nrc.total)} + {usd(s.mrc.total)} = <strong>{usd(s.firstPayment)}</strong></p>
        <p className="mt-1"><strong>{q.contract.replace("{{months}}", String(s.termMonths))}:</strong> {usd(s.nrc.total)} + {s.termMonths} × {usd(s.mrc.total)} = <strong>{usd(s.contractValue)}</strong></p>
      </div>
    </div>
  );
}

/** A1 (D10): the automatic quote of an extra on-site visit — price, deadline and accept / "No la necesito". */
function ExtraVisitQuote({ id, token, quote, pdfHref }: { id: string; token: string; quote: QuotePublic; pdfHref: string }) {
  const q = t.quote;
  const x = q.extraVisit;
  const ev = quote.extraVisit;
  const day = ev ? formatDateTime(ev.scheduledAt) : "";
  return (
    <>
      <PageIntro title={x.title.replace("{{number}}", quote.number)} text={`${q.for}: ${quote.company ?? quote.contactName}`}>
        {ev ? (
          <>
            <p className="mt-4 leading-7 text-ink" data-testid="extra-visit-intro">
              {x.intro
                .replace("{{ticket}}", ev.ticketNumber ?? x.ticketFallback)
                .replace("{{day}}", day)
                .replace("{{included}}", String(ev.visitsIncluded))}
            </p>
            {quote.status === "enviada" ? (
              <p className="mt-2 font-semibold text-brand-dark" data-testid="extra-visit-deadline">
                {x.deadline.replace("{{deadline}}", formatDateTime(ev.acceptBy))}
              </p>
            ) : null}
          </>
        ) : null}
      </PageIntro>
      <Section>
        <Container className="max-w-3xl">
          <Lines quote={quote} />
          <dl className="mt-6 ml-auto max-w-sm space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-muted">{q.subtotal}</dt><dd>{money(quote.subtotal)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">{q.itbms}</dt><dd>{money(quote.itbms)}</dd></div>
            <div className="flex justify-between border-t border-line pt-2 text-base font-bold text-brand-dark"><dt>{x.total}</dt><dd data-testid="quote-total">{money(quote.total)}</dd></div>
          </dl>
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
              <h2 className="text-2xl font-bold text-ink sm:text-3xl">{x.acceptTitle}</h2>
              <p className="mt-2 leading-7 text-muted">{x.acceptText}</p>
              <div className="mt-8">
                <ExtraVisitAnswer id={id} token={token} siteKey={docsEnv.turnstileSiteKey} />
              </div>
            </>
          ) : quote.status === "aceptada" ? (
            <p className="text-lg text-ink" data-testid="extra-visit-accepted">{x.accepted.replace("{{day}}", day)}</p>
          ) : quote.status === "rechazada" ? (
            <p className="text-lg text-ink" data-testid="extra-visit-rejected">{x.rejected}</p>
          ) : quote.status === "anulada" ? (
            <p className="text-muted" data-testid="extra-visit-voided">{x.voided}</p>
          ) : (
            <p className="text-muted" data-testid="extra-visit-expired">{x.expired}</p>
          )}
        </Container>
      </Section>
    </>
  );
}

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
  if (quote.kind === "visita_extra") return <ExtraVisitQuote id={id} token={token} quote={quote} pdfHref={pdfHref} />;

  return (
    <>
      <PageIntro title={q.title.replace("{{number}}", quote.number)} text={`${q.for}: ${quote.company ?? quote.contactName}`}>
        <p className="mt-2 text-sm text-muted">{q.validUntil.replace("{{date}}", formatDay(quote.validUntil))}</p>
      </PageIntro>
      <Section>
        <Container className="max-w-3xl">
          {quote.services ? <ServicesBlocks s={quote.services} /> : null}
          {quote.services ? null : <Lines quote={quote} />}
          {quote.editable && quote.status === "enviada" ? <QuoteQuantities key={`${quote.total}-${quote.monthlyTotal}`} id={id} token={token} editable={quote.editable} /> : null}
          {quote.services ? null : (
          <dl className="mt-6 ml-auto max-w-sm space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-muted">{q.subtotal}</dt><dd>{money(quote.subtotal)}</dd></div>
            {Number(quote.discount) > 0 ? <div className="flex justify-between"><dt className="text-muted">{q.discount}</dt><dd>−{money(quote.discount)}</dd></div> : null}
            <div className="flex justify-between"><dt className="text-muted">{q.itbms}</dt><dd>{money(quote.itbms)}</dd></div>
            <div className="flex justify-between border-t border-line pt-2 text-base font-bold text-brand-dark"><dt>{oneTimeOnly(quote) ? q.totalOnce : q.firstPayment}</dt><dd data-testid="quote-total">{money(quote.total)}</dd></div>
            {oneTimeOnly(quote) ? null : <div className="flex justify-between text-base font-semibold"><dt>{q.monthlyTotal}</dt><dd data-testid="quote-monthly">{money(quote.monthlyTotal)}</dd></div>}
          </dl>
          )}
          {quote.services ? null : <Split quote={quote} />}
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
                <QuoteAccept id={id} token={token} defaultCompany={quote.company ?? ""} siteKey={docsEnv.turnstileSiteKey} />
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
