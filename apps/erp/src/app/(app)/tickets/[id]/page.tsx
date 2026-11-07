import { Checkbox, Field, Input, Select, Textarea, buttonClasses } from "@vijor/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { auth } from "@/auth";
import { ActionForm } from "@/components/action-form";
import { SlaBox } from "@/components/sla";
import { type MonitoringData, MonitoringPanel } from "@/components/ticket-monitoring";
import { TicketSecurity } from "@/components/ticket-security";
import { TicketTimeline } from "@/components/ticket-timeline";
import { TicketVisits } from "@/components/ticket-visits";
import { PageHeader, Panel, Pill, ServiceProblem } from "@/components/ui";
import {
  assignTicketAction,
  classifyTicketAction,
  closeTicketAction,
  noteTicketAction,
  replyTicketAction,
  resolveTicketAction,
  scheduleVisitAction,
  ticketAccountAction,
  ticketStatusAction,
} from "@/lib/actions";
import { ApiError, api, apiResult, isNextControlFlow, tryApi } from "@/lib/api";
import { MANUAL_TICKET_KINDS, OPEN_TICKET_STATUSES, PRIORITY, RESOLUTION, TICKET_CHANNEL, TICKET_KIND, TICKET_STATUS, dateTime } from "@/lib/format";
import type { AlertView, BackupView, LinkIncidentView, MonitoreoStatus, TechnicianView, TicketDetail } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const back = (
  <Link href="/tickets" className={buttonClasses("ghost", "sm")}>
    ← Volver a la cola
  </Link>
);

/** Monitoring tickets link back to monitoreo by their external ref (decision 3) or channel. */
async function loadMonitoring(t: TicketDetail): Promise<MonitoringData | null> {
  const ref = t.externalRef ?? "";
  if (ref.startsWith("backup:")) {
    const agentId = ref.slice("backup:".length);
    return { kind: "backup", result: UUID.test(agentId) ? await apiResult<BackupView[]>("monitoreo", `/backups?agentId=${agentId}`) : null };
  }
  if (ref.startsWith("rmm:") || (t.channel === "rmm" && !ref.startsWith("link:"))) {
    return { kind: "alert", result: await apiResult<AlertView[]>("monitoreo", `/alerts?ticketId=${t.id}`) };
  }
  if (ref.startsWith("link:") || Boolean(t.link) || t.channel === "monitor" || t.kind === "enlace") {
    // by incident id: a flap after staff closed the incident's first ticket opens a new ticket (fresh id, same
    // `link:<incidentId>` ref), while monitoreo's link_incidents.ticket_ref keeps the first ticket's id
    const incidentId = ref.startsWith("link:") ? ref.slice("link:".length) : (t.link?.incidentId ?? "");
    const query = UUID.test(incidentId) ? `id=${incidentId}` : `ticketId=${t.id}`;
    // the credit threshold labels "No aplica (menos de 6 horas)" (A1 D30); without it the column says "—"
    const [result, status] = await Promise.all([
      apiResult<LinkIncidentView[]>("monitoreo", `/link-incidents?${query}`),
      tryApi<MonitoreoStatus | null>("monitoreo", "/status", null),
    ]);
    return { kind: "link", result, thresholdMin: status?.creditClaimThresholdMin ?? null };
  }
  return null;
}

interface AccountOption {
  id: string;
  company: string;
}

/**
 * "Cliente del ticket" (admin/coordinador; mesa accepts `accountId` in PATCH only from them): a request registered
 * "Sin cliente", or a WhatsApp ticket matched to the wrong account (shared phone numbers, trap #39).
 */
async function TicketAccountForm({ t }: { t: TicketDetail }) {
  const accounts = await apiResult<AccountOption[]>("clientes", "/accounts?status=activo");
  if (!accounts.ok) {
    return (
      <div className="mt-4 border-t border-line pt-4">
        <ServiceProblem what="Clientes" status={accounts.status} />
      </div>
    );
  }
  const options = [...accounts.data].sort((a, b) => a.company.localeCompare(b.company, "es"));
  if (t.accountId && !options.some((o) => o.id === t.accountId)) options.unshift({ id: t.accountId, company: t.account?.company ?? t.company ?? "Cliente actual" });
  return (
    <ActionForm
      action={ticketAccountAction}
      submitLabel={t.accountId ? "Cambiar cliente" : "Asignar cliente"}
      variant="secondary"
      className="mt-4 space-y-3 border-t border-line pt-4"
      resetOnSuccess={false}
    >
      <input type="hidden" name="id" value={t.id} />
      <Field
        label="Cliente del ticket"
        htmlFor="ticket-account"
        hint={t.accountId ? "Corrige el cliente si el ticket quedó en la cuenta equivocada." : "Sin cliente no se puede agendar una visita en sitio."}
      >
        <Select id="ticket-account" name="accountId" required defaultValue={t.accountId ?? ""}>
          <option value="" disabled>
            Elige un cliente
          </option>
          {options.map((a) => (
            <option key={a.id} value={a.id}>{a.company}</option>
          ))}
        </Select>
      </Field>
    </ActionForm>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function classificationText(t: TicketDetail): string {
  const c = t.classification;
  if (!c) return "—";
  if (c.auto) return `Automática (${c.rule})`;
  // overriddenBy is the Keycloak subject (an id, not a name): the timeline already says who changed it
  return c.overriddenBy ? "Corregida a mano" : "Elegida a mano";
}

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  let raw: TicketDetail;
  try {
    raw = await api<TicketDetail>("mesa", `/tickets/${id}`);
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    console.error(`[erp] mesa /tickets/${id}:`, err instanceof Error ? err.message : err);
    return (
      <div className="space-y-6">
        <PageHeader title="Ticket" actions={back} />
        <ServiceProblem what="Mesa de ayuda" status={err instanceof ApiError ? err.status : null} />
      </div>
    );
  }
  // a ticket without activity may come without the collections: never blank the page for that
  const t: TicketDetail = { ...raw, events: raw.events ?? [], visits: raw.visits ?? [], security: raw.security ?? null };
  const [session, technicians, monitoring] = await Promise.all([auth(), tryApi<TechnicianView[]>("mesa", "/technicians", []), loadMonitoring(t)]);

  const roles = session?.roles ?? [];
  const canEdit = roles.some((r) => r === "admin" || r === "coordinador" || r === "tecnico");
  const canCoordinate = roles.some((r) => r === "admin" || r === "coordinador");
  const open = OPEN_TICKET_STATUSES.includes(t.status);
  const closed = t.status === "cerrado";
  const replyTo = t.customerWhatsapp ?? t.requester.phone ?? t.account?.whatsapp ?? null;
  const sites = t.account?.sites ?? [];
  const site = sites.find((s) => s.siteId === t.siteId) ?? null;
  const coveredSites = sites.filter((s) => s.onsiteCoverage);
  const uncoveredSites = sites.filter((s) => !s.onsiteCoverage);
  const defaultSiteId = coveredSites.find((s) => s.siteId === t.siteId)?.siteId ?? coveredSites[0]?.siteId ?? "";
  // the statuses a person sets by hand (statusBody): en_sitio comes from the check-in, resuelto from "Resolver"
  const statusDefault = t.status === "esperando_cliente" || t.status === "asignado" ? t.status : "en_proceso";
  const assignable = technicians.filter((x) => x.active || x.id === t.assignee?.id);
  const customer = t.account?.company ?? t.company;
  const isAdmin = roles.includes("admin");
  const isSecurity = t.kind === "incidente_seguridad";
  // A1 (§5.2.4): mesa's hint, shown until the incident is confirmed (the kind then says it)
  const suspected = !isSecurity && !t.security ? (t.classification?.suspectedSecurity ?? null) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${t.number} · ${t.subject}`}
        subtitle={[customer ?? (t.leadId ? "Prospecto" : "Sin cliente"), `abierto ${dateTime(t.openedAt)}`].join(" · ")}
        actions={
          <>
            <Pill value={t.status} label={TICKET_STATUS[t.status]} />
            <Pill value={t.priority} label={`Prioridad ${PRIORITY[t.priority] ?? t.priority}`} />
            <Pill value={t.kind} label={TICKET_KIND[t.kind] ?? t.kind} />
            <Pill value={t.channel} label={TICKET_CHANNEL[t.channel] ?? t.channel} />
            {t.accountStatus === "suspendido" ? <Pill value="vencida" label="Cuenta suspendida" /> : null}
          </>
        }
      />

      {suspected ? (
        <div data-testid="security-suspected">
          <Pill value="sospecha" label={`Posible incidente de seguridad: «${suspected}»`} />
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Panel title="Conversación">
            <TicketTimeline events={t.events} />
            {open && canEdit ? (
              <ActionForm action={replyTicketAction} submitLabel="Enviar respuesta" className="mt-4 border-t border-line pt-4">
                <input type="hidden" name="id" value={t.id} />
                <Field label="Respuesta al cliente" htmlFor="reply-body" hint={replyTo ? `Se envía por WhatsApp a ${replyTo}` : "Sin WhatsApp del cliente"}>
                  <Textarea id="reply-body" name="body" required maxLength={4000} />
                </Field>
              </ActionForm>
            ) : null}
            {!closed && canEdit ? (
              <ActionForm action={noteTicketAction} submitLabel="Guardar nota" variant="secondary" className="mt-4 border-t border-line pt-4">
                <input type="hidden" name="id" value={t.id} />
                <Field label="Nota interna" htmlFor="note-body" hint="Solo la ve el equipo: no se envía al cliente.">
                  <Textarea id="note-body" name="body" required maxLength={4000} className="min-h-20" />
                </Field>
              </ActionForm>
            ) : null}
            {closed ? <p className="mt-4 text-sm text-muted">Ticket cerrado: solo lectura.</p> : null}
          </Panel>

          <TicketSecurity t={t} canEdit={canCoordinate} open={open} />

          {monitoring ? <MonitoringPanel data={monitoring} link={t.link} ticketId={t.id} canEdit={canCoordinate} /> : null}

          <Panel title="Visitas en sitio">
            <TicketVisits visits={t.visits} ticketId={t.id} canCancel={canCoordinate} canQuote={isAdmin} />
          </Panel>
        </div>

        <aside className="space-y-6">
          <Panel title="SLA">
            <SlaBox sla={t.sla} />
          </Panel>

          <Panel title="Cliente y contacto">
            <dl className="mt-3 space-y-2 text-sm">
              <Row label="Cliente">
                {t.accountId ? (
                  <Link href={`/clientes/${t.accountId}`} className="text-brand hover:underline">{customer ?? "Ver cuenta"}</Link>
                ) : t.leadId ? (
                  <Link href={`/leads/${t.leadId}`} className="text-brand hover:underline">Prospecto</Link>
                ) : (
                  "Sin cliente"
                )}
              </Row>
              {site ? <Row label="Sede">{site.name} · {site.address}</Row> : null}
              <Row label="Contacto">{[t.requester.name, t.requester.phone, t.requester.email].filter(Boolean).join(" · ") || "—"}</Row>
              <Row label="WhatsApp del cliente">{t.customerWhatsapp ?? "—"}</Row>
              <Row label="Avisos al cliente">{t.notifyCustomer ? "Sí, por WhatsApp" : "No"}</Row>
              <Row label="Responsable">{t.assignee?.name ?? "Sin asignar"}</Row>
              <Row label="Clasificación">{classificationText(t)}</Row>
              <Row label="Actualizado">{dateTime(t.updatedAt)}</Row>
              {t.resolvedAt ? <Row label="Fecha de resolución">{dateTime(t.resolvedAt)}</Row> : null}
              {t.closedAt ? <Row label="Fecha de cierre">{dateTime(t.closedAt)}</Row> : null}
              {t.resolutionCode ? <Row label="Resolución">{RESOLUTION[t.resolutionCode] ?? t.resolutionCode}</Row> : null}
            </dl>
            {t.resolutionNote ? (
              <div className="mt-3 border-t border-line pt-3 text-sm">
                <p className="text-muted">Nota interna de cierre</p>
                <p className="whitespace-pre-wrap">{t.resolutionNote}</p>
              </div>
            ) : null}
            {t.customerSummary ? (
              <div className="mt-3 border-t border-line pt-3 text-sm">
                <p className="text-muted">Resumen para el cliente</p>
                <p className="whitespace-pre-wrap">{t.customerSummary}</p>
              </div>
            ) : null}
            {t.description ? (
              <div className="mt-3 border-t border-line pt-3 text-sm">
                <p className="text-muted">Descripción</p>
                <p className="whitespace-pre-wrap break-words">{t.description}</p>
              </div>
            ) : null}
          </Panel>

          {!closed && canEdit ? (
            <Panel title="Gestión">
              {open ? (
                <ActionForm action={ticketStatusAction} submitLabel="Cambiar estado" variant="secondary" className="mt-3 space-y-3">
                  <input type="hidden" name="id" value={t.id} />
                  <Field label="Estado" htmlFor="status-select">
                    <Select id="status-select" name="status" defaultValue={statusDefault}>
                      <option value="en_proceso">En proceso</option>
                      <option value="esperando_cliente">Esperando al cliente</option>
                      <option value="asignado">Asignado</option>
                    </Select>
                  </Field>
                  <Field label="Comentario (opcional)" htmlFor="status-note">
                    <Input id="status-note" name="note" maxLength={2000} />
                  </Field>
                </ActionForm>
              ) : null}
              {open && canCoordinate ? (
                <ActionForm action={assignTicketAction} submitLabel="Asignar" variant="secondary" className="mt-4 border-t border-line pt-4" resetOnSuccess={false}>
                  <input type="hidden" name="id" value={t.id} />
                  <Field label="Técnico" htmlFor="assignee">
                    <Select id="assignee" name="assigneeId" defaultValue={t.assignee?.id ?? ""}>
                      <option value="">Sin asignar</option>
                      {assignable.map((x) => (
                        <option key={x.id} value={x.id}>{x.name}</option>
                      ))}
                    </Select>
                  </Field>
                </ActionForm>
              ) : null}
              <ActionForm action={classifyTicketAction} submitLabel="Corregir clasificación" variant="secondary" className="mt-4 space-y-3 border-t border-line pt-4" resetOnSuccess={false}>
                <input type="hidden" name="id" value={t.id} />
                <div className="grid grid-cols-2 gap-3">
                  {isSecurity ? (
                    // a security incident is set (and kept) by its own panel: mesa refuses the kind here (use_security_endpoint, security_open)
                    <div className="text-sm">
                      <p className="text-muted">Tipo</p>
                      <p>{TICKET_KIND["incidente_seguridad"]}</p>
                    </div>
                  ) : (
                    <Field label="Tipo" htmlFor="class-kind">
                      <Select id="class-kind" name="kind" defaultValue={t.kind}>
                        {MANUAL_TICKET_KINDS.map((k) => (
                          <option key={k} value={k}>{TICKET_KIND[k] ?? k}</option>
                        ))}
                      </Select>
                    </Field>
                  )}
                  <Field label="Prioridad" htmlFor="class-priority">
                    <Select id="class-priority" name="priority" defaultValue={t.priority}>
                      {Object.entries(PRIORITY).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <p className="text-xs text-muted">Clasificación actual: {classificationText(t)}.</p>
              </ActionForm>
              {canCoordinate ? <TicketAccountForm t={t} /> : null}
            </Panel>
          ) : null}

          {open && canCoordinate ? (
            <Panel title="Agendar visita en sitio" testId="schedule-visit">
              {!t.account ? (
                // mesa books a support visit only for a ticket with an account (F4.2.1, 409 sin_cuenta), so a free
                // address form could never succeed: the coordinator assigns the customer first ("Cliente del ticket")
                <p className="mt-2 text-sm text-muted" data-testid="no-account">
                  {t.accountId
                    ? "La mesa de ayuda todavía no recibe los datos de este cliente: intenta de nuevo en unos minutos."
                    : "Este ticket no tiene cliente: asígnale uno en «Cliente del ticket» (Gestión) para agendar una visita en sitio."}
                </p>
              ) : coveredSites.length === 0 ? (
                // with an account a visit goes to one of its covered sites (§9.3): a free-text address would skip the coverage check (F4.2.2)
                <p className="mt-2 text-sm text-muted" data-testid="no-onsite-coverage">
                  Ninguna sede de {t.account.company} tiene cobertura en sitio: no se puede agendar una visita de soporte para esta cuenta.
                  {uncoveredSites.length > 0 ? ` Sedes sin cobertura: ${uncoveredSites.map((s) => s.name).join(", ")}.` : ""}
                </p>
              ) : (
                <ActionForm action={scheduleVisitAction} submitLabel="Agendar visita en sitio" className="mt-3 space-y-3">
                  <input type="hidden" name="id" value={t.id} />
                  <Field label="Sede" htmlFor="visit-site">
                    <Select id="visit-site" name="siteId" defaultValue={defaultSiteId}>
                      {coveredSites.map((s) => (
                        <option key={s.siteId} value={s.siteId}>{s.name} · {s.address}</option>
                      ))}
                    </Select>
                  </Field>
                  {uncoveredSites.length > 0 ? <p className="text-xs text-muted">Sin cobertura en sitio: {uncoveredSites.map((s) => s.name).join(", ")}.</p> : null}
                  <Field label="Fecha deseada (opcional)" htmlFor="visit-wanted" hint="Vacío: el primer horario libre desde el siguiente día hábil.">
                    <Input id="visit-wanted" name="wantedAt" type="datetime-local" />
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox name="customerRequested" className="mt-0" />
                    A pedido del cliente
                  </label>
                </ActionForm>
              )}
            </Panel>
          ) : null}

          {open && canEdit ? (
            <Panel title="Resolver">
              <ActionForm action={resolveTicketAction} submitLabel="Resolver ticket" className="mt-3 space-y-3">
                <input type="hidden" name="id" value={t.id} />
                <Field label="Código de resolución" htmlFor="resolve-code">
                  <Select id="resolve-code" name="resolutionCode" required defaultValue="">
                    <option value="" disabled>
                      Elige un código
                    </option>
                    {Object.entries(RESOLUTION).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Nota interna de cierre" htmlFor="resolve-note">
                  <Textarea id="resolve-note" name="note" maxLength={2000} className="min-h-20" />
                </Field>
                <Field
                  label="Resumen para el cliente (se envía por WhatsApp)"
                  htmlFor="resolve-summary"
                  hint={t.notifyCustomer ? undefined : "Este ticket no avisa al cliente: el resumen queda guardado pero no se envía."}
                >
                  <Textarea id="resolve-summary" name="customerSummary" maxLength={1000} className="min-h-20" />
                </Field>
              </ActionForm>
            </Panel>
          ) : null}

          {t.status === "resuelto" && canCoordinate ? (
            <Panel title="Cerrar">
              <ActionForm action={closeTicketAction} submitLabel="Cerrar ticket" variant="secondary" className="mt-3 space-y-3" confirm="¿Cerrar este ticket? Un ticket cerrado ya no se puede reabrir.">
                <input type="hidden" name="id" value={t.id} />
                <Field label="Nota de cierre (opcional)" htmlFor="close-note">
                  <Input id="close-note" name="note" maxLength={2000} />
                </Field>
              </ActionForm>
            </Panel>
          ) : null}

          {back}
        </aside>
      </div>
    </div>
  );
}
