import { Amount } from "@/components/conta-ui";
import { tryApi } from "@/lib/api";
import { dateTime } from "@/lib/format";
import type { LeadAttribution, TouchView } from "@/lib/types";

function Touch({ title, t, channelLabel, campaign }: { title: string; t: TouchView | undefined; channelLabel: string | undefined; campaign: string | undefined }) {
  const sourceMedium = [t?.source, t?.medium].filter(Boolean).join(" / ");
  return (
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      <dl className="mt-1 space-y-0.5 text-sm">
        <div><dt className="inline text-muted">Canal: </dt><dd className="inline">{t?.channelLabel ?? channelLabel ?? "—"}</dd></div>
        {sourceMedium ? <div><dt className="inline text-muted">Fuente / medio: </dt><dd className="inline">{sourceMedium}</dd></div> : null}
        {(t?.campaign ?? campaign) ? <div><dt className="inline text-muted">Campaña: </dt><dd className="inline">{t?.campaign ?? campaign}</dd></div> : null}
        {t?.referrer ? <div><dt className="inline text-muted">Vino de: </dt><dd className="inline break-all">{t.referrer}</dd></div> : null}
        {t?.landingPath ? <div><dt className="inline text-muted">Página de entrada: </dt><dd className="inline break-all">{t.landingPath}</dd></div> : null}
        {t?.at ? <div><dt className="inline text-muted">Fecha: </dt><dd className="inline">{dateTime(t.at)}</dd></div> : null}
      </dl>
    </div>
  );
}

const yes = (b: boolean): string => (b ? "Sí" : "No");

/**
 * Phase 6 (§13.3): panel "Origen" of the lead page — first and last touch and the funnel to money, from mercadeo
 * `GET /leads/:id/attribution`. Hidden when mercadeo is down or does not know the lead (`tryApi`), so the lead page
 * never depends on it.
 */
export async function LeadAttributionPanel({ leadId }: { leadId: string }) {
  const a = await tryApi<LeadAttribution | null>("mercadeo", `/leads/${leadId}/attribution`, null);
  if (!a) return null;
  return (
    <section className="rounded-xl border border-line bg-white p-5" data-testid="lead-attribution">
      <h2 className="font-bold">Origen</h2>
      <div className="mt-3 space-y-4">
        <Touch title="Primer contacto" t={a.first} channelLabel={a.firstChannelLabel ?? a.firstChannel} campaign={a.firstCampaign} />
        <Touch title="Último contacto" t={a.last} channelLabel={a.lastChannelLabel ?? a.lastChannel} campaign={a.lastCampaign} />
        <div>
          <h3 className="text-sm font-semibold">Embudo</h3>
          <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-sm">
            <dt className="text-muted">Visita</dt><dd>{yes(a.funnel.visitRequested)}</dd>
            <dt className="text-muted">Cotización</dt><dd>{yes(a.funnel.quoteSent)}</dd>
            <dt className="text-muted">Contrato</dt><dd>{yes(a.funnel.contractSigned)}{a.funnel.signedMonthly ? <> · $<Amount value={a.funnel.signedMonthly} /> al mes</> : null}</dd>
            <dt className="text-muted">Facturado</dt><dd>$<Amount value={a.funnel.invoicedNet} /> <span className="text-xs text-muted">sin ITBMS</span></dd>
            <dt className="text-muted">Cobrado</dt><dd>$<Amount value={a.funnel.collected} /></dd>
          </dl>
        </div>
      </div>
    </section>
  );
}
