import { buttonClasses } from "@vijor/ui";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { QuoteForm } from "@/components/quote-form";
import { QuoteShare } from "@/components/quote-share";
import { PageHeader, Pill } from "@/components/ui";
import { sendQuoteAction, voidQuoteAction } from "@/lib/actions";
import { ApiError, api, tryApi } from "@/lib/api";
import { QUOTE_KIND, QUOTE_STATUS, dateTime, money } from "@/lib/format";
import { type Preset, toQuoteInitial } from "@/lib/quote-items";

interface Quote {
  id: string; number: string; status: string; token: string; subtotal: string; discount: string; itbms: string; total: string; monthlyTotal: string; promoApplied: string | null; validUntil: string; sentAt: string | null; acceptedAt: string | null; pdfKey: string | null;
  lines: { description: string; qty: number; unitPrice: string; lineTotal: string; recurring: boolean }[];
  request?: Record<string, unknown> | null | undefined;
  lead: { id: string; contactName: string; company: string | null; phone: string | null; email: string | null };
  contract: { id: string; number: string; status: string } | null;
  // A1 (§3.12)
  kind?: "plan" | "visita_extra" | undefined; rejectedAt?: string | null | undefined; voidedAt?: string | null | undefined; voidReason?: string | null | undefined;
}

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let q: Quote;
  try {
    q = await api<Quote>("ventas", `/quotes/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  // Pablo 17-12: a draft or sent quote of products opens ready to modify (plans, add-ons and links stay read-only here)
  const req = q.request ?? {};
  const onlyItems = Array.isArray(req["items"]) && (req["items"] as unknown[]).length > 0 && !req["supportPlanCode"] && !(Array.isArray(req["addons"]) && (req["addons"] as unknown[]).length) && !(Array.isArray(req["internetLinks"]) && (req["internetLinks"] as unknown[]).length) && !(Array.isArray(req["internetSites"]) && (req["internetSites"] as unknown[]).length);
  const editable = (q.kind ?? "plan") === "plan" && (q.status === "borrador" || q.status === "enviada") && onlyItems;
  const presets = editable ? await tryApi<Preset[]>("ventas", "/item-presets", []) : [];
  const site = process.env["PUBLIC_SITE_URL"] ?? "http://localhost:3100";
  const link = `${site}/cotizacion/${q.id}?token=${q.token}`;
  return (
    <div className="space-y-6">
      <PageHeader title={`Cotización ${q.number}`} subtitle={`${q.lead.company ?? q.lead.contactName} · ${q.lead.phone ?? ""} ${q.lead.email ?? ""}`} actions={<Pill value={q.status} label={QUOTE_STATUS[q.status]} />} />
      <div className="grid gap-6 lg:grid-cols-3">
        {editable ? (
          <div className="rounded-xl border border-line bg-white p-5 lg:col-span-2" data-testid="quote-edit">
            <p className="mb-3 text-xs text-muted">Cambia lo que necesites: el número y el enlace del cliente no cambian.</p>
            <QuoteForm leadId={q.lead.id} plans={[]} promo={null} combo={null} addons={[]} initial={toQuoteInitial(q.request)} presets={presets} editQuoteId={q.id} />
          </div>
        ) : (
        <div className="rounded-xl border border-line bg-white p-5 lg:col-span-2">
          <table className="data"><thead><tr><th>Concepto</th><th>Cant.</th><th>Precio unit.</th><th>Total</th><th>Cobro</th></tr></thead>
            <tbody>{q.lines.map((l, i) => (<tr key={i}><td>{l.description}</td><td>{l.qty}</td><td>{money(l.unitPrice)}</td><td>{money(l.lineTotal)}</td><td>{l.recurring ? "mensual" : "único"}</td></tr>))}</tbody>
          </table>
          <dl className="ml-auto mt-4 max-w-xs space-y-1 text-sm">
            <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(q.subtotal)}</dd></div>
            {Number(q.discount) > 0 ? <div className="flex justify-between"><dt>Descuento combo</dt><dd>−{money(q.discount)}</dd></div> : null}
            <div className="flex justify-between"><dt>ITBMS</dt><dd>{money(q.itbms)}</dd></div>
            <div className="flex justify-between font-bold"><dt>Primer pago</dt><dd>{money(q.total)}</dd></div>
            <div className="flex justify-between font-bold text-brand-dark"><dt>Mensualidad</dt><dd>{money(q.monthlyTotal)}</dd></div>
          </dl>
        </div>
        )}
        <aside className="space-y-4">
          <div className="rounded-xl border border-line bg-white p-5 text-sm">
            <p><span className="text-muted">Tipo:</span> {QUOTE_KIND[q.kind ?? "plan"]}</p>
            <p><span className="text-muted">{q.kind === "visita_extra" ? "Aceptar hasta:" : "Válida hasta:"}</span> {dateTime(q.validUntil)}</p>
            <p><span className="text-muted">Enviada:</span> {dateTime(q.sentAt)}</p>
            <p><span className="text-muted">Aceptada:</span> {dateTime(q.acceptedAt)}</p>
            {q.rejectedAt ? <p><span className="text-muted">Rechazada:</span> {dateTime(q.rejectedAt)}</p> : null}
            {q.voidedAt ? <p><span className="text-muted">Anulada:</span> {dateTime(q.voidedAt)}{q.voidReason ? ` · ${q.voidReason}` : ""}</p> : null}
            {q.contract ? <p className="mt-2"><span className="text-muted">Contrato:</span> <Link href={`/contratos/${q.contract.id}`} className="text-brand hover:underline">{q.contract.number}</Link> ({q.contract.status})</p> : null}
            <p className="mt-2"><Link href={`/leads/${q.lead.id}`} className="text-brand hover:underline">Ver lead</Link></p>
          </div>
          {q.status === "borrador" || q.status === "enviada" ? (
            <div className="rounded-xl border border-line bg-white p-5">
              <ActionForm action={sendQuoteAction} submitLabel={q.status === "borrador" ? "Enviar al cliente" : "Reenviar"}>
                <input type="hidden" name="id" value={q.id} />
                <p className="text-xs text-muted">Genera el PDF y la manda por el WhatsApp de Vijor y por correo.</p>
              </ActionForm>
              <ActionForm action={voidQuoteAction} submitLabel="Anular cotización" variant="ghost" confirm="¿Anular esta cotización? No se puede deshacer." className="mt-3">
                <input type="hidden" name="id" value={q.id} />
              </ActionForm>
            </div>
          ) : null}
          {q.status !== "borrador" ? (
            <>
              <QuoteShare link={link} />
              <div className="rounded-xl border border-line bg-white p-5 text-sm">
                <p className="font-semibold">Enlace público</p>
                <a href={link} target="_blank" rel="noopener" className="break-all text-brand hover:underline" data-testid="quote-link">{link}</a>
              </div>
            </>
          ) : null}
          {(q.kind ?? "plan") === "plan" ? (
            <div className="space-y-2 rounded-xl border border-line bg-white p-5" data-testid="quote-duplicate">
              <p className="font-semibold">Duplicar</p>
              <Link href={`/cotizaciones/nueva?lead=${q.lead.id}&from=${q.id}`} className={`${buttonClasses("secondary", "md")} w-full justify-center`}>Otra cotización para este cliente</Link>
              <Link href={`/cotizaciones/nueva?from=${q.id}`} className={`${buttonClasses("ghost", "md")} w-full justify-center`}>Copiar para otro cliente</Link>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
