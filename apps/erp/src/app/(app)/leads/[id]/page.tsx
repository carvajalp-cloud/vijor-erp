import { buttonClasses } from "@vijor/ui";
import Link from "next/link";
import { notFound } from "next/navigation";

import { LeadAttributionPanel } from "@/components/lead-attribution";
import { LeadPanel } from "@/components/lead-panel";
import { QuoteForm } from "@/components/quote-form";
import { PageHeader, Pill } from "@/components/ui";
import { ApiError, api, tryApi } from "@/lib/api";
import { CONTRACT_STATUS, QUOTE_STATUS, STAGES, dateTime, money } from "@/lib/format";
import type { Preset } from "@/lib/quote-items";

interface Lead {
  id: string; stage: string; contactName: string; company: string | null; phone: string | null; email: string | null; need: string; channel: string; source: string; message: string | null;
  ownerId: string | null; lostReason: string | null; details: Record<string, unknown>; createdAt: string;
  events: { id: string; kind: string; data: Record<string, unknown> | null; at: string }[];
  visitRequests: { id: string; status: string; wantedAt: string | null; address: string; technicianName: string | null }[];
  quotes: { id: string; number: string; status: string; monthlyTotal: string; createdAt: string }[];
  contracts: { id: string; number: string; status: string; signedAt: string | null }[];
}
type LeadCollections = Pick<Lead, "events" | "visitRequests" | "quotes" | "contracts">;
type LeadResponse = Omit<Lead, keyof LeadCollections> & Partial<LeadCollections>;
interface Catalog { plans: { code: string; name: string; type: string; price: string; maxUsers: number }[]; addons?: { code: string; name: string; price: string; billing?: "mensual" | "unico" | undefined }[] | undefined; installationPromo: { available: boolean; fallbackPrice: string } | null; comboRule: { percent: string; active: boolean } | null }

const txt = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

const KIND: Record<string, string> = { creado: "Lead creado", etapa: "Cambio de etapa", asignado: "Asignado", nota: "Nota", visita_solicitada: "Visita solicitada", visita_confirmada: "Visita confirmada", visita_rechazada: "Visita sin cupo", visita_cancelada: "Visita cancelada", cotizacion_creada: "Cotización creada", cotizacion_enviada: "Cotización enviada", cotizacion_aceptada: "Cotización aceptada", contrato_enviado: "Contrato enviado a firma", contrato_reenviado: "Enlace reenviado", contrato_firmado: "Contrato firmado", ganado: "Cliente creado", whatsapp_recibido: "WhatsApp recibido", correo_recibido: "Correo recibido", firma_correo_habilitada: "Código por correo habilitado" };

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const createdAccount = (await searchParams)["cliente"];
  const newAccount = typeof createdAccount === "string" && /^[0-9a-f-]{36}$/i.test(createdAccount) ? createdAccount : null;
  const { id } = await params;
  let raw: LeadResponse;
  try {
    raw = await api<LeadResponse>("ventas", `/leads/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  // a lead without activity may come without the collections — never blank the page for that
  const lead: Lead = { events: [], visitRequests: [], quotes: [], contracts: [], ...raw };
  const catalog = await tryApi<Catalog>("ventas", "/catalog", { plans: [], addons: [], installationPromo: null, comboRule: null });
  const presets = await tryApi<Preset[]>("ventas", "/item-presets", []);
  const open = !["ganado", "perdido"].includes(lead.stage);

  return (
    <div className="space-y-8">
      <PageHeader title={lead.contactName} subtitle={[lead.company, lead.phone, lead.email].filter(Boolean).join(" · ")} actions={<Pill value={lead.stage} label={STAGES[lead.stage]} />} />
      {newAccount ? (
        <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm" role="status" data-testid="lead-new-account">
          También se creó el cliente <strong>{lead.company}</strong> con {lead.contactName} como contacto.{" "}
          <a href={`/clientes/${newAccount}`} className="font-semibold text-brand hover:underline">Completar su RUC</a> cuando lo tengas.
        </div>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="space-y-6 lg:col-span-2">
          <div className="rounded-xl border border-line bg-white p-5">
            <h2 className="font-bold">Datos</h2>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div><dt className="text-muted">Necesidad</dt><dd>{lead.need}</dd></div>
              <div><dt className="text-muted">Origen</dt><dd>{lead.source} · {lead.channel}</dd></div>
              <div><dt className="text-muted">Responsable</dt><dd>{lead.ownerId ?? "sin asignar"}</dd></div>
              <div><dt className="text-muted">Creado</dt><dd>{dateTime(lead.createdAt)}</dd></div>
              {txt(lead.details["users"]) ? <div><dt className="text-muted">Usuarios</dt><dd>{txt(lead.details["users"])}</dd></div> : null}
              {txt(lead.details["planCode"]) ? <div><dt className="text-muted">Plan de interés</dt><dd>{txt(lead.details["planCode"])}</dd></div> : null}
              {lead.message ? <div className="sm:col-span-2"><dt className="text-muted">Mensaje</dt><dd className="whitespace-pre-wrap">{lead.message}</dd></div> : null}
            </dl>
          </div>

          {lead.visitRequests.length > 0 ? (
            <div className="rounded-xl border border-line bg-white p-5">
              <h2 className="font-bold">Visita sin costo</h2>
              <ul className="mt-2 text-sm">
                {lead.visitRequests.map((v) => (
                  <li key={v.id}>{v.status} · {v.wantedAt ? dateTime(v.wantedAt) : "—"} · {v.address}{v.technicianName ? ` · ${v.technicianName}` : ""}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="rounded-xl border border-line bg-white p-5">
            <h2 className="font-bold">Cotizaciones</h2>
            {lead.quotes.length === 0 ? <p className="mt-2 text-sm text-muted">Sin cotizaciones.</p> : (
              <table className="data mt-2"><thead><tr><th>Número</th><th>Estado</th><th>Mensualidad</th><th>Creada</th></tr></thead>
                <tbody>{lead.quotes.map((q) => (<tr key={q.id}><td><Link href={`/cotizaciones/${q.id}`} className="text-brand hover:underline">{q.number}</Link></td><td><Pill value={q.status} label={QUOTE_STATUS[q.status]} /></td><td>{money(q.monthlyTotal)}</td><td>{dateTime(q.createdAt)}</td></tr>))}</tbody>
              </table>
            )}
            {lead.contracts.length > 0 ? (
              <>
                <h3 className="mt-4 font-semibold">Contratos</h3>
                <ul className="mt-1 text-sm">{lead.contracts.map((c) => (<li key={c.id}><Link href={`/contratos/${c.id}`} className="text-brand hover:underline">{c.number}</Link> · <Pill value={c.status} label={CONTRACT_STATUS[c.status]} />{c.signedAt ? ` · firmado ${dateTime(c.signedAt)}` : ""}</li>))}</ul>
              </>
            ) : null}
            {open ? (
              <div className="mt-5 border-t border-line pt-5">
                <h3 className="font-semibold">Nueva cotización</h3>
                <QuoteForm presets={presets} leadId={lead.id} plans={catalog.plans} promo={catalog.installationPromo} combo={catalog.comboRule} addons={catalog.addons ?? []} defaultUsers={Number(txt(lead.details["users"])) || undefined} defaultPlan={txt(lead.details["planCode"]) || undefined} />
              </div>
            ) : null}
          </div>
        </section>

        <aside className="space-y-6">
          <LeadPanel id={lead.id} stage={lead.stage} ownerId={lead.ownerId} open={open} />
          {/* Phase 6 (§13.3): origin and funnel from mercadeo; hidden when mercadeo is down */}
          <LeadAttributionPanel leadId={lead.id} />
          <div className="rounded-xl border border-line bg-white p-5">
            <h2 className="font-bold">Línea de tiempo</h2>
            <ol className="mt-3 space-y-3 text-sm">
              {[...lead.events].reverse().map((e) => (
                <li key={e.id} className="border-l-2 border-brand/40 pl-3">
                  <p className="font-medium">{KIND[e.kind] ?? e.kind}</p>
                  <p className="text-xs text-muted">{dateTime(e.at)}</p>
                  {e.kind === "nota" && txt(e.data?.["text"]) ? <p className="mt-1 whitespace-pre-wrap">{txt(e.data?.["text"])}</p> : null}
                  {e.kind === "correo_recibido" && txt(e.data?.["subject"]) ? <p className="mt-1 font-medium">{txt(e.data?.["subject"])}</p> : null}
                  {(e.kind === "whatsapp_recibido" || e.kind === "correo_recibido") && txt(e.data?.["text"]) ? <p className="mt-1 italic">“{txt(e.data?.["text"])}”</p> : null}
                  {e.kind === "etapa" && e.data ? <p className="text-xs text-muted">{txt(e.data["from"])} → {txt(e.data["to"])}</p> : null}
                </li>
              ))}
            </ol>
          </div>
          <Link href="/leads" className={buttonClasses("ghost", "sm")}>← Volver a leads</Link>
        </aside>
      </div>
    </div>
  );
}
