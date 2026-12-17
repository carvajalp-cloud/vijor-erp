import { buttonClasses } from "@vijor/ui";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ActivityForm, TaskActions } from "@/components/activity-forms";
import { LeadAttributionPanel } from "@/components/lead-attribution";
import { type LeadCard, LeadCardForm } from "@/components/lead-card";
import { type Diagnostic, LeadDiagnostics } from "@/components/lead-diagnostics";
import { LeadPanel, type TeamMember } from "@/components/lead-panel";
import { LeadServers, type ScanReport, type ServerItem } from "@/components/lead-servers";
import { QuoteForm } from "@/components/quote-form";
import { PageHeader, Pill } from "@/components/ui";
import { ApiError, api, tryApi } from "@/lib/api";
import { ACTIVITY_KIND, ACTIVITY_OUTCOME, CONTRACT_STATUS, FUNNEL, PRIORITY_LABEL, PROPOSAL_STATUS, NEED_LABEL, PROSPECT_SOURCE, QUOTE_STATUS, STAGES, dateTime, money } from "@/lib/format";
import type { Preset } from "@/lib/quote-items";
import servicesCopy from "@/messages/es-PA.json";

interface Activity { id: string; kind: string; outcome: string | null; subject: string | null; notes: string | null; dueAt: string | null; doneAt: string | null; ownerName: string | null; autoKey: string | null }
interface Lead extends LeadCard {
  stage: string; contactName: string; company: string | null; phone: string | null; email: string | null; need: string; channel: string; source: string; message: string | null;
  ownerId: string | null; ownerName: string | null; funnelStep: string | null; lostReason: string | null; details: Record<string, unknown>; createdAt: string; nextActionAt: string | null; consent: boolean;
  events: { id: string; kind: string; data: Record<string, unknown> | null; at: string }[];
  visitRequests: { id: string; status: string; wantedAt: string | null; address: string; technicianName: string | null }[];
  quotes: { id: string; number: string; status: string; monthlyTotal: string; createdAt: string }[];
  contracts: { id: string; number: string; status: string; signedAt: string | null }[];
  activities: Activity[];
  proposals: { id: string; number: string; title: string; status: string; total: string; createdAt: string }[];
  /** A4 (Phase 9): 2027 services proposals */
  serviceProposals: { id: string; number: string; status: keyof typeof servicesCopy.servicios.estado; mrcTotal: string; nrcTotal: string; createdAt: string }[];
}
type LeadCollections = Pick<Lead, "events" | "visitRequests" | "quotes" | "contracts" | "activities" | "proposals" | "serviceProposals">;
type LeadResponse = Omit<Lead, keyof LeadCollections> & Partial<LeadCollections>;

const txt = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

const KIND: Record<string, string> = { creado: "Lead creado", etapa: "Cambio de etapa", asignado: "Asignado", nota: "Nota", visita_solicitada: "Visita solicitada", visita_confirmada: "Visita confirmada", visita_rechazada: "Visita sin cupo", visita_cancelada: "Visita cancelada", cotizacion_creada: "Cotización creada", cotizacion_enviada: "Cotización enviada", cotizacion_aceptada: "Cotización aceptada", contrato_enviado: "Contrato enviado a firma", contrato_reenviado: "Enlace reenviado", contrato_firmado: "Contrato firmado", ganado: "Cliente creado", whatsapp_recibido: "WhatsApp recibido", correo_recibido: "Correo recibido", firma_correo_habilitada: "Código por correo habilitado", embudo: "Avance en el embudo", propuesta_creada: "Propuesta creada", propuesta_por_aprobar: "Propuesta enviada a aprobación", propuesta_aprobada: "Propuesta aprobada", propuesta_borrador: "Propuesta devuelta", propuesta_enviada: "Propuesta enviada", propuesta_aceptada: "Propuesta aceptada", propuesta_rechazada: "Propuesta rechazada", propuesta_anulada: "Propuesta anulada", diagnostico: "Autodiagnóstico", escaneo: "Informe de escaneo" };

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
  const lead: Lead = { events: [], visitRequests: [], quotes: [], contracts: [], activities: [], proposals: [], serviceProposals: [], ...raw };
  const [team, presets, diagnostics, scans] = await Promise.all([
    tryApi<TeamMember[]>("ventas", "/sales-team", []),
    tryApi<Preset[]>("ventas", "/item-presets", []),
    tryApi<Diagnostic[]>("ventas", `/leads/${id}/diagnosticos`, []),
    tryApi<ScanReport[]>("ventas", `/leads/${id}/escaneos`, []),
  ]);
  // Phase 14: the servers block shows for a servers lead, an inventory, a report or the scan step
  const servers = Array.isArray(lead.details["servers"]) ? (lead.details["servers"] as ServerItem[]) : [];
  const showServers = servers.length > 0 || scans.length > 0 || txt(lead.details["planCode"]) === "servidores" || lead.funnelStep === "escaneo_gratis";
  const open = !["ganado", "perdido", "spam"].includes(lead.stage);
  const pending = lead.activities.filter((a) => !a.doneAt && a.dueAt).sort((a, b) => a.dueAt!.localeCompare(b.dueAt!));
  const done = lead.activities.filter((a) => a.doneAt);

  return (
    <div className="space-y-8">
      <PageHeader
        title={lead.company ? `${lead.company} · ${lead.contactName}` : lead.contactName}
        subtitle={[lead.contactRole, lead.phone, lead.email].filter(Boolean).join(" · ")}
        actions={
          <div className="flex flex-wrap gap-2">
            {lead.funnelStep && open ? <Pill value="enviada" label={FUNNEL[lead.funnelStep]} /> : null}
            <Pill value={lead.stage} label={STAGES[lead.stage]} />
          </div>
        }
      />
      {newAccount ? (
        <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm" role="status" data-testid="lead-new-account">
          También se creó el cliente <strong>{lead.company}</strong> con {lead.contactName} como contacto.{" "}
          <a href={`/clientes/${newAccount}`} className="font-semibold text-brand hover:underline">Completar su RUC</a> cuando lo tengas.
        </div>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="space-y-6 lg:col-span-2">
          <div className="rounded-xl border border-line bg-white p-5" data-testid="lead-next">
            <h2 className="font-bold">Próximo paso</h2>
            {pending.length === 0 ? (
              <p className={`mt-2 text-sm ${open ? "text-red-600" : "text-muted"}`}>{open ? "Sin próximo paso: agéndalo abajo al registrar la actividad (regla 2 del manual)." : "—"}</p>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {pending.map((a) => (
                  <li key={a.id} className="grid gap-2 py-2 md:grid-cols-2">
                    <div className="text-sm">
                      <p className="font-medium">{ACTIVITY_KIND[a.kind] ?? a.kind}{a.subject ? ` · ${a.subject}` : ""}</p>
                      <p className="text-xs text-muted">{dateTime(a.dueAt)}{a.ownerName ? ` · ${a.ownerName}` : ""}{a.autoKey ? " · automática" : ""}</p>
                    </div>
                    <TaskActions task={{ id: a.id, kind: a.kind, subject: a.subject, dueAt: a.dueAt!, leadId: lead.id }} />
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 border-t border-line pt-4">
              <h3 className="font-semibold">Registrar actividad</h3>
              <ActivityForm leadId={lead.id} open={open} />
            </div>
          </div>

          <div className="rounded-xl border border-line bg-white p-5">
            <h2 className="font-bold">Datos</h2>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div><dt className="text-muted">Le interesa</dt><dd>{NEED_LABEL[lead.need] ?? lead.need}</dd></div>
              <div><dt className="text-muted">Origen</dt><dd>{lead.source} · {lead.channel}{lead.prospectSource ? ` · ${PROSPECT_SOURCE[lead.prospectSource]}` : ""}</dd></div>
              <div><dt className="text-muted">Prioridad</dt><dd>{lead.priority ? PRIORITY_LABEL[String(lead.priority)] : "—"}</dd></div>
              <div><dt className="text-muted">Valor estimado</dt><dd>{lead.estimatedValue ? money(lead.estimatedValue) : "—"}</dd></div>
              <div><dt className="text-muted">Creado</dt><dd>{dateTime(lead.createdAt)}</dd></div>
              <div><dt className="text-muted">Mercadeo automático</dt><dd>{lead.consent ? "Puede recibir seguimiento" : "No (prospecto en frío)"}</dd></div>
              {lead.signal ? <div className="sm:col-span-2"><dt className="text-muted">Señal</dt><dd>{lead.signal}</dd></div> : null}
              {lead.linkedinUrl ? <div><dt className="text-muted">LinkedIn</dt><dd><a href={lead.linkedinUrl} className="text-brand hover:underline" target="_blank" rel="noreferrer">Abrir perfil</a></dd></div> : null}
              {txt(lead.details["users"]) ? <div><dt className="text-muted">Usuarios</dt><dd>{txt(lead.details["users"])}</dd></div> : null}
              {txt(lead.details["planCode"]) ? <div><dt className="text-muted">Plan de interés</dt><dd>{txt(lead.details["planCode"])}</dd></div> : null}
              {lead.lostReason ? <div className="sm:col-span-2"><dt className="text-muted">Motivo de pérdida</dt><dd>{lead.lostReason}</dd></div> : null}
              {lead.message ? <div className="sm:col-span-2"><dt className="text-muted">Mensaje / notas</dt><dd className="whitespace-pre-wrap">{lead.message}</dd></div> : null}
            </dl>
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-semibold text-brand">Editar ficha (rubro, tamaño, señal, fuente, prioridad…)</summary>
              <LeadCardForm lead={lead} />
            </details>
          </div>

          <LeadDiagnostics leadId={lead.id} name={lead.contactName} phone={lead.phone} items={diagnostics} open={open} />

          {showServers ? <LeadServers leadId={lead.id} servers={servers} scans={scans} open={open} /> : null}

          <div className="rounded-xl border border-line bg-white p-5" data-testid="lead-services">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold">{servicesCopy.servicios.titulo}</h2>
              {open ? <Link href={`/leads/${lead.id}/servicios`} className={buttonClasses("primary", "md", "min-h-12")}>Nueva propuesta de servicios</Link> : null}
            </div>
            {lead.serviceProposals.length > 0 ? (
              <table className="data mt-2"><thead><tr><th>Número</th><th>Estado</th><th>Al mes</th><th>Una sola vez</th></tr></thead>
                <tbody>{lead.serviceProposals.map((p) => (<tr key={p.id}><td><Link href={`/servicios/${p.id}`} className="text-brand hover:underline">{p.number}</Link></td><td><Pill value={p.status} label={servicesCopy.servicios.estado[p.status]} /></td><td>{money(p.mrcTotal)}</td><td>{money(p.nrcTotal)}</td></tr>))}</tbody>
              </table>
            ) : null}
          </div>

          <div className="rounded-xl border border-line bg-white p-5" data-testid="lead-proposals">
            <div className="flex items-center justify-between">
              <h2 className="font-bold">Propuestas de proyecto</h2>
              <Link href={`/leads/${lead.id}/propuesta`} className={buttonClasses("secondary", "sm")}>Nueva propuesta</Link>
            </div>
            {lead.proposals.length === 0 ? (
              <p className="mt-2 text-sm text-muted">Equipos, licencias e instalaciones. Toda propuesta pasa por la aprobación de Pablo.</p>
            ) : (
              <table className="data mt-2"><thead><tr><th>Número</th><th>Título</th><th>Estado</th><th>Total</th></tr></thead>
                <tbody>{lead.proposals.map((p) => (<tr key={p.id}><td><Link href={`/propuestas/${p.id}`} className="text-brand hover:underline">{p.number}</Link></td><td>{p.title}</td><td><Pill value={p.status} label={PROPOSAL_STATUS[p.status]} /></td><td>{money(p.total)}</td></tr>))}</tbody>
              </table>
            )}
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
                <h3 className="font-semibold">Cotización de otros productos y servicios</h3>
                <p className="text-xs text-muted">Los servicios mensuales se cotizan arriba, con «Nueva propuesta de servicios».</p>
                {/* owner 2026-12-08 (decision 2): the old plans (Conecta, Básico/Negocio/Empresa) are no longer offered; signed contracts keep theirs */}
                <QuoteForm presets={presets} leadId={lead.id} plans={[]} promo={null} combo={null} addons={[]} defaultUsers={Number(txt(lead.details["users"])) || undefined} defaultPlan={txt(lead.details["planCode"]) || undefined} />
              </div>
            ) : null}
          </div>
        </section>

        <aside className="space-y-6">
          <LeadPanel id={lead.id} stage={lead.stage} ownerId={lead.ownerId} ownerName={lead.ownerName} funnelStep={lead.funnelStep} open={open} team={team} />
          {/* Phase 6 (§13.3): origin and funnel from mercadeo; hidden when mercadeo is down */}
          <LeadAttributionPanel leadId={lead.id} />
          <div className="rounded-xl border border-line bg-white p-5" data-testid="lead-activities">
            <h2 className="font-bold">Actividades ({done.length})</h2>
            <ol className="mt-3 space-y-3 text-sm">
              {done.map((a) => (
                <li key={a.id} className="border-l-2 border-brand pl-3">
                  <p className="font-medium">{ACTIVITY_KIND[a.kind] ?? a.kind}{a.outcome ? ` · ${ACTIVITY_OUTCOME[a.outcome] ?? a.outcome}` : ""}</p>
                  <p className="text-xs text-muted">{dateTime(a.doneAt)}{a.ownerName ? ` · ${a.ownerName}` : ""}</p>
                  {a.subject ? <p>{a.subject}</p> : null}
                  {a.notes ? <p className="mt-1 whitespace-pre-wrap">{a.notes}</p> : null}
                </li>
              ))}
            </ol>
          </div>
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
                  {e.kind === "embudo" && e.data ? <p className="text-xs text-muted">{FUNNEL[txt(e.data["from"])] ?? "—"} → {FUNNEL[txt(e.data["to"])] ?? "—"}</p> : null}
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
