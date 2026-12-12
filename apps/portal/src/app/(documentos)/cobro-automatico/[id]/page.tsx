import { Container, Section } from "@vijor/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BillingAutoRefresh } from "@/documentos/components/billing-auto-refresh";
import { BillingSetup } from "@/documentos/components/billing-setup";
import { PageIntro } from "@/documentos/components/page-intro";
import { facturacion, ID_RE, setupGateways, TOKEN_RE } from "@/documentos/lib/facturacion";
import { t } from "@/documentos/lib/t";

/** Tokenized customer page (F10.1): never indexed, never in the sitemap or linked from the site. */
export const metadata: Metadata = { title: t.billing.setup.title, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function PaymentSetupPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string; estado?: string }> }) {
  const { id } = await params;
  const { token, estado } = await searchParams;
  if (!ID_RE.test(id) || !token || !TOKEN_RE.test(token)) notFound();
  const s = t.billing.setup;
  const [result, status] = await Promise.all([facturacion.setupPublic(id, token), facturacion.status()]);

  if (!result.ok) {
    return (
      <Container className="max-w-2xl py-24 text-center">
        <p className="text-muted" data-testid={result.status === 410 ? "setup-expired" : "setup-not-found"}>
          {result.status === 410 ? s.expired : t.common.notFoundText}
        </p>
      </Container>
    );
  }
  const setup = result.data;
  const gateways = setupGateways(status.ok ? status.data : null, setup);

  return (
    <>
      <PageIntro title={s.title} text={setup.company}>
        <p className="mt-4 max-w-3xl leading-7 text-muted">{s.intro}</p>
      </PageIntro>
      <Section>
        <Container className="max-w-2xl">
          {setup.status === "completado" ? (
            <p className="text-lg font-semibold text-ink" role="status" data-testid="setup-done">
              {s.done}
            </p>
          ) : setup.status === "expirado" ? (
            <p className="text-muted" data-testid="setup-expired">
              {s.expired}
            </p>
          ) : estado === "volver" ? (
            <>
              <p className="text-lg text-ink" role="status" data-testid="setup-pending">
                {t.billing.invoice.pending}
              </p>
              <BillingAutoRefresh />
            </>
          ) : gateways.length > 0 ? (
            <BillingSetup id={id} token={token} gateways={gateways} consentText={setup.consentText} />
          ) : (
            <p className="text-muted" data-testid="setup-unavailable">
              {t.common.errorGeneric}
            </p>
          )}
        </Container>
      </Section>
    </>
  );
}
