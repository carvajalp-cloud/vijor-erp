import { Field, Input, Select, Textarea } from "@vijor/ui";
import type { ReactNode } from "react";

import { ActionForm } from "@/components/action-form";
import { Panel, Pill } from "@/components/ui";
import { closeSecurityAction, confirmSecurityAction, updateSecurityAction } from "@/lib/actions";
import { DETECTED_BY, PERSONAL_DATA, SECURITY_STAGE, dateTime, panamaInputValue, securityDisplayLabel } from "@/lib/format";
import type { SecurityIncidentView, TicketDetail } from "@/lib/types";

const CLOSED_REASON: Record<string, string> = { notificado_por_cliente: "El cliente ya lo informó", no_aplica: "No aplica: no hubo datos personales afectados" };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function PersonalDataSelect({ id, defaultValue }: { id: string; defaultValue: string }) {
  return (
    <Field label="¿Hay datos personales afectados?" htmlFor={id}>
      <Select id={id} name="personalData" defaultValue={defaultValue}>
        {Object.entries(PERSONAL_DATA).map(([k, v]) => (
          <option key={k} value={k}>{v}</option>
        ))}
      </Select>
    </Field>
  );
}

/** "Confirmar incidente de seguridad" (R2): starts the customer's 72-hour clock and the immediate notice (A1 §5.2). */
function ConfirmForm({ t }: { t: TicketDetail }) {
  const suspected = t.classification?.suspectedSecurity;
  return (
    <ActionForm
      action={confirmSecurityAction}
      submitLabel="Confirmar incidente de seguridad"
      className="mt-3 space-y-3"
      confirm="¿Confirmar el incidente de seguridad? Avisamos de inmediato al cliente por WhatsApp y correo."
    >
      <input type="hidden" name="id" value={t.id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Cuándo lo conocimos" htmlFor="sec-known" hint="Hora de Panamá. Por defecto, la apertura del ticket.">
          <Input id="sec-known" name="knownAt" type="datetime-local" defaultValue={panamaInputValue(t.openedAt)} />
        </Field>
        <Field label="Cómo lo detectamos" htmlFor="sec-detected">
          <Select id="sec-detected" name="detectedBy" defaultValue={suspected ? "pista" : "cliente"}>
            {Object.entries(DETECTED_BY).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Qué pasó (lo verá el cliente)" htmlFor="sec-summary">
        <Textarea id="sec-summary" name="summary" maxLength={2000} className="min-h-20" />
      </Field>
      <Field label="Qué estamos haciendo (lo verá el cliente)" htmlFor="sec-measures">
        <Textarea id="sec-measures" name="measures" maxLength={2000} className="min-h-20" />
      </Field>
      <PersonalDataSelect id="sec-personal" defaultValue="por_determinar" />
      <p className="text-xs text-muted" data-testid="security-help">
        Al confirmar, avisamos de inmediato al cliente por WhatsApp y correo y empieza el plazo de 72 horas que tiene para informar a la ANTAI.
      </p>
    </ActionForm>
  );
}

function Notices({ s }: { s: SecurityIncidentView }) {
  const rows = s.notices.filter((n) => n.at !== null || n.skipped);
  if (rows.length === 0) return <p className="text-sm text-muted">Sin avisos enviados todavía.</p>;
  return (
    <ul className="space-y-1 text-sm" data-testid="security-notices">
      {rows.map((n) => (
        <li key={n.stage} className="flex justify-between gap-3">
          <span>{SECURITY_STAGE[n.stage] ?? n.stage}</span>
          <span className="text-muted">{n.skipped ? "No se envió (ya había pasado)" : dateTime(n.at)}</span>
        </li>
      ))}
    </ul>
  );
}

function UpdateForm({ t, s }: { t: TicketDetail; s: SecurityIncidentView }) {
  return (
    <ActionForm action={updateSecurityAction} submitLabel="Actualizar detalle" variant="secondary" className="mt-4 space-y-3 border-t border-line pt-4" resetOnSuccess={false}>
      <input type="hidden" name="id" value={t.id} />
      <Field label="Qué pasó (lo verá el cliente)" htmlFor="sec-u-summary">
        <Textarea id="sec-u-summary" name="summary" maxLength={2000} defaultValue={s.summary ?? ""} className="min-h-20" />
      </Field>
      <Field label="Qué estamos haciendo (lo verá el cliente)" htmlFor="sec-u-measures">
        <Textarea id="sec-u-measures" name="measures" maxLength={2000} defaultValue={s.measures ?? ""} className="min-h-20" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <PersonalDataSelect id="sec-u-personal" defaultValue={s.personalData} />
        <Field label="Personas afectadas (estimado)" htmlFor="sec-u-affected">
          <Input id="sec-u-affected" name="affectedEstimate" type="number" min={0} step={1} defaultValue={s.affectedEstimate ?? ""} />
        </Field>
      </div>
      <Field label="Tipos de datos afectados" htmlFor="sec-u-categories" hint="Separados por comas, ej.: nombres, correos, cédulas.">
        <Input id="sec-u-categories" name="dataCategories" maxLength={1300} defaultValue={s.dataCategories.join(", ")} />
      </Field>
      <p className="text-xs text-muted">El próximo aviso al cliente lleva el detalle más reciente.</p>
    </ActionForm>
  );
}

function CloseForm({ t }: { t: TicketDetail }) {
  return (
    <ActionForm action={closeSecurityAction} submitLabel="Registrar cierre" variant="secondary" className="mt-4 space-y-3 border-t border-line pt-4">
      <input type="hidden" name="id" value={t.id} />
      <fieldset className="space-y-2 text-sm">
        <legend className="mb-1 font-medium">Registrar cierre</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="reason" value="notificado_por_cliente" required />
          El cliente ya lo informó
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="reason" value="no_aplica" />
          No aplica: no hubo datos personales afectados
        </label>
      </fieldset>
      <Field label="Fecha en que el cliente lo informó" htmlFor="sec-c-reported" hint="Solo si el cliente ya lo informó. Vacío: ahora.">
        <Input id="sec-c-reported" name="customerReportedAt" type="datetime-local" />
      </Field>
      <Field label="Nota" htmlFor="sec-c-note">
        <Textarea id="sec-c-note" name="note" required minLength={3} maxLength={2000} className="min-h-20" />
      </Field>
    </ActionForm>
  );
}

function Confirmed({ t, s, canEdit }: { t: TicketDetail; s: SecurityIncidentView; canEdit: boolean }) {
  const open = s.status === "abierto";
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-1">
        <Pill value={s.display} label={securityDisplayLabel(s.display, s.hoursLeft)} />
        {s.simulated ? <Pill value="simulado" label="simulado" /> : null}
      </div>
      <dl className="mt-3 space-y-1 text-sm" data-testid="security-record">
        <Row label="Lo conocimos">{dateTime(s.knownAt)}</Row>
        <Row label="Plazo del cliente">{dateTime(s.deadlineAt)}</Row>
        <Row label="Cómo lo detectamos">{DETECTED_BY[s.detectedBy] ?? s.detectedBy}</Row>
        <Row label="¿Hay datos personales afectados?">{PERSONAL_DATA[s.personalData] ?? s.personalData}</Row>
        <Row label="Tipos de datos afectados">{s.dataCategories.length > 0 ? s.dataCategories.join(", ") : "—"}</Row>
        <Row label="Personas afectadas (estimado)">{s.affectedEstimate ?? "—"}</Row>
        <Row label="Confirmado">{`${dateTime(s.confirmedAt)} · ${s.confirmedBy}`}</Row>
        {s.closedAt ? <Row label="Cerrado">{`${dateTime(s.closedAt)} · ${s.closedReason ? (CLOSED_REASON[s.closedReason] ?? s.closedReason) : "—"}`}</Row> : null}
        {s.customerReportedAt ? <Row label="El cliente lo informó">{dateTime(s.customerReportedAt)}</Row> : null}
      </dl>
      {s.summary ? (
        <div className="mt-3 border-t border-line pt-3 text-sm">
          <p className="text-muted">Qué pasó (lo ve el cliente)</p>
          <p className="whitespace-pre-wrap">{s.summary}</p>
        </div>
      ) : null}
      {s.measures ? (
        <div className="mt-3 border-t border-line pt-3 text-sm">
          <p className="text-muted">Qué estamos haciendo (lo ve el cliente)</p>
          <p className="whitespace-pre-wrap">{s.measures}</p>
        </div>
      ) : null}
      {s.closeNote ? (
        <div className="mt-3 border-t border-line pt-3 text-sm">
          <p className="text-muted">Nota de cierre</p>
          <p className="whitespace-pre-wrap">{s.closeNote}</p>
        </div>
      ) : null}
      <div className="mt-3 border-t border-line pt-3">
        <h3 className="mb-1 text-sm font-semibold">Avisos enviados</h3>
        <Notices s={s} />
      </div>
      {open && canEdit ? (
        <>
          <UpdateForm t={t} s={s} />
          <CloseForm t={t} />
        </>
      ) : null}
    </>
  );
}

/**
 * The security incident of a ticket (A1 §5.2, §5.8): the confirmation form for admin/coordinador while none exists,
 * then the 72-hour clock, the notices and the register fields. Every number and state comes from mesa.
 */
export function TicketSecurity({ t, canEdit, open }: { t: TicketDetail; canEdit: boolean; open: boolean }) {
  const s = t.security ?? null;
  if (s) {
    return (
      <Panel title="Incidente de seguridad" testId="ticket-security">
        <Confirmed t={t} s={s} canEdit={canEdit} />
      </Panel>
    );
  }
  if (!canEdit || !open) return null;
  return (
    <Panel title="Incidente de seguridad" testId="ticket-security">
      {t.accountId ? (
        // collapsed on ordinary tickets; open when mesa's hint flagged a possible incident
        <details className="mt-2" open={Boolean(t.classification?.suspectedSecurity)}>
          <summary className="cursor-pointer text-sm font-medium text-brand">Confirmar incidente de seguridad</summary>
          <ConfirmForm t={t} />
        </details>
      ) : (
        <p className="mt-2 text-sm text-muted">Este ticket no tiene cliente: asígnale uno en «Cliente del ticket» (Gestión) para confirmar un incidente de seguridad.</p>
      )}
    </Panel>
  );
}
