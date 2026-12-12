import { Container, Section, buttonClasses } from "@vijor/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ContractSign } from "@/documentos/components/contract-sign";
import { PageIntro } from "@/documentos/components/page-intro";
import { formatDay, money } from "@/documentos/lib/format";
import { t } from "@/documentos/lib/t";
import { ventas } from "@/documentos/lib/ventas";

export const metadata: Metadata = { title: t.signing.metaTitle, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function SigningPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string }> }) {
  const { id } = await params;
  const { token } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id) || !token || !/^[0-9a-f]{48}$/.test(token)) notFound();
  const result = await ventas.contractPublic(id, token);
  const s = t.signing;
  if (!result.ok) {
    return (
      <Container className="max-w-2xl py-24 text-center">
        <p className="text-muted">{s.notFound}</p>
      </Container>
    );
  }
  const c = result.data;
  const pdfHref = `/api/contratos/${id}?token=${token}&accion=pdf`;

  return (
    <>
      <PageIntro title={s.title.replace("{{number}}", c.number)} text={c.status === "firmado" ? undefined : s.intro} />
      <Section>
        <Container className="max-w-3xl">
          <h2 className="text-xl font-bold text-ink">{s.summary}</h2>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2" data-testid="contract-summary">
            <div><dt className="text-xs uppercase tracking-wide text-muted">{s.company}</dt><dd className="font-medium">{c.company} · {c.ruc}</dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-muted">{s.plan}</dt><dd className="font-medium">{c.planName}</dd></div>
            {c.users > 0 ? <div><dt className="text-xs uppercase tracking-wide text-muted">{s.users}</dt><dd className="font-medium">{c.users}</dd></div> : null}
            {c.internetSites.length > 0 ? <div><dt className="text-xs uppercase tracking-wide text-muted">{s.internet}</dt><dd className="font-medium">{c.internetSites.join(", ")}</dd></div> : null}
            {/* A3: a one-time sale (only product lines, no monthly part) has no monthly fee and no term to show */}
            {Number(c.monthlyTotal) > 0 ? (
              <>
                <div><dt className="text-xs uppercase tracking-wide text-muted">{s.monthly}</dt><dd className="font-medium">{money(c.monthlyTotal)}</dd></div>
                <div><dt className="text-xs uppercase tracking-wide text-muted">{s.term}</dt><dd className="font-medium">{s.termMonths.replace("{{n}}", String(c.termMonths))}</dd></div>
              </>
            ) : null}
          </dl>
          <a href={pdfHref} target="_blank" rel="noopener" className={buttonClasses("secondary", "md", "mt-6")} data-testid="contract-pdf">
            {c.status === "firmado" ? s.signedPdf : s.pdf}
          </a>
          {c.status !== "firmado" && c.documentSha256 ? (
            <p className="mt-3 break-all text-xs text-muted" data-testid="document-hash">
              {s.documentHash.replace("{{hash}}", c.documentSha256)}
            </p>
          ) : null}
        </Container>
      </Section>
      <Section className="bg-slate-50">
        <Container className="max-w-3xl">
          {c.status === "firmado" ? (
            <div data-testid="contract-signed">
              <h2 className="text-2xl font-bold text-ink">{s.signed}</h2>
              <p className="mt-2 leading-7 text-muted">{s.signedText.replace("{{number}}", c.number).replace("{{date}}", c.signedAt ? formatDay(c.signedAt) : "")}</p>
            </div>
          ) : (
            <ContractSign
              id={id}
              token={token}
              number={c.number}
              company={c.company}
              channels={c.channels}
              maskedWhatsapp={c.maskedWhatsapp}
              maskedEmail={c.maskedEmail}
              declarations={c.declarations}
              documentSha256={c.documentSha256}
            />
          )}
        </Container>
      </Section>
    </>
  );
}
