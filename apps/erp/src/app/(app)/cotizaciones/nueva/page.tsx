import Link from "next/link";

import { QuoteForm } from "@/components/quote-form";
import { QuoteStart } from "@/components/quote-start";
import { PageHeader } from "@/components/ui";
import { tryApi } from "@/lib/api";
import { isUuid } from "@/lib/params";
import { type Preset, toQuoteInitial } from "@/lib/quote-items";

interface Lead { id: string; stage: string; contactName: string; company: string | null; phone: string | null; email: string | null; details: Record<string, unknown> | null }

/**
 * «Cotizar»: one page from "who is it for" to "send". Step 1 (no `lead`) finds or creates the person; step 2 is the
 * quoter with «Mis productos». `from` = duplicate another quote (its plan, sites and lines are the starting point).
 */
export default async function QuickQuotePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (k: string): string | undefined => (typeof sp[k] === "string" ? (sp[k]) : undefined);
  const leadId = one("lead");
  const from = one("from");
  const fromId = from && isUuid(from) ? from : undefined;

  if (!leadId || !isUuid(leadId)) {
    return (
      <div className="max-w-2xl">
        <PageHeader title={fromId ? "Duplicar cotización" : "Cotizar"} subtitle={fromId ? "Elige para quién es la copia" : "Busca al cliente o escribe uno nuevo"} />
        <QuoteStart from={fromId} error={one("error")} />
      </div>
    );
  }

  const [lead, presets, source] = await Promise.all([
    tryApi<Lead | null>("ventas", `/leads/${leadId}`, null),
    tryApi<Preset[]>("ventas", "/item-presets", []),
    fromId ? tryApi<{ request?: unknown; number?: string } | null>("ventas", `/quotes/${fromId}`, null) : Promise.resolve(null),
  ]);
  if (!lead) {
    return (
      <div className="max-w-2xl">
        <PageHeader title="Cotizar" />
        <p className="rounded-xl border border-line bg-white p-5 text-sm">No encontré ese lead. <Link href="/cotizaciones/nueva" className="font-semibold text-brand hover:underline">Empezar de nuevo</Link></p>
      </div>
    );
  }
  const users = Number(lead.details?.["users"]);
  return (
    <div className="space-y-4">
      <PageHeader
        title={source?.number ? `Cotizar (copia de ${source.number})` : "Cotizar"}
        subtitle={[lead.company, lead.contactName, lead.phone, lead.email].filter(Boolean).join(" · ")}
        actions={<Link href={`/leads/${lead.id}`} className="text-sm font-semibold text-brand hover:underline">Ver lead</Link>}
      />
      <p className="text-xs text-muted">Otros productos y trabajos. Los servicios 2027 van en la propuesta: <Link href={`/leads/${lead.id}/servicios`} className="font-semibold text-brand hover:underline">armar propuesta de servicios</Link>.</p>
      <div className="rounded-xl border border-line bg-white p-5">
        <QuoteForm
          leadId={lead.id}
          // owner 2026-12-08 (decision 2): only other products and services here; the 2027 services go by the lead card wizard
          plans={[]}
          promo={null}
          combo={null}
          addons={[]}
          defaultUsers={users > 0 ? users : undefined}
          initial={source ? toQuoteInitial(source.request) : undefined}
          presets={presets}
          openAfterCreate
        />
      </div>
    </div>
  );
}
