import { Field, Input, Select, Textarea } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { Panel, Pill } from "@/components/ui";
import { closeClaimAction, escalateClaimAction, registerClaimAction, respondClaimAction } from "@/lib/actions";
import { CLAIM_CATEGORY, CLAIM_STAGE, claimDisplayLabel, dateTime, dayLabel, dueDateOf, panamaInputValue } from "@/lib/format";
import type { ClaimView, TicketDetail } from "@/lib/types";

/** Ticket channels a customer claim can come from (mesa refuses the others: rmm, monitor). */
const CLAIM_CHANNELS: ReadonlySet<string> = new Set(["whatsapp", "email", "portal", "manual"]);

/**
 * A2 «Reclamos y derechos del usuario» on a ticket: «Marcar como reclamo» (number RC-…, written answer within 10 Panamá
 * business days), its traffic light and notices, «Registrar respuesta escrita» (stops the clock), the ASEP escalation
 * and the closing. Big buttons and fields; the categories are buttons, never a drop-down list.
 */
export function TicketClaim({ t, claim, canEdit }: { t: TicketDetail; claim: ClaimView | null; canEdit: boolean }) {
  if (!claim) {
    if (!canEdit || !CLAIM_CHANNELS.has(t.channel)) return null;
    return (
      <Panel title="Reclamo del cliente" testId="ticket-claim">
        <p className="mt-1 text-sm text-muted">Si el cliente presenta un reclamo (sobre el enlace, su facturación o la calidad del servicio), regístralo: tiene número y respuesta escrita en un máximo de 10 días hábiles.</p>
        <ActionForm action={registerClaimAction} submitLabel="Marcar como reclamo" className="mt-3 space-y-3" confirm="¿Registrar este ticket como reclamo del cliente? Empieza el plazo de 10 días hábiles.">
          <input type="hidden" name="id" value={t.id} />
          <Field label="Sobre qué es el reclamo" htmlFor="claim-category">
            <Select id="claim-category" name="category" buttons="always" defaultValue="enlace">
              {Object.entries(CLAIM_CATEGORY).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </Select>
          </Field>
          <Field label="Cuándo lo recibimos" htmlFor="claim-received" hint="Hora de Panamá. Por defecto, la apertura del ticket.">
            <Input id="claim-received" name="receivedAt" type="datetime-local" defaultValue={panamaInputValue(t.openedAt)} />
          </Field>
        </ActionForm>
      </Panel>
    );
  }
  return (
    <Panel title={`Reclamo ${claim.number}`} testId="ticket-claim">
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Pill value={claim.display} label={claimDisplayLabel(claim.display, claim.businessDaysLeft)} />
        <span className="text-sm text-muted">{CLAIM_CATEGORY[claim.category] ?? claim.category}</span>
      </div>
      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between gap-3"><dt className="text-muted">Recibido</dt><dd>{dateTime(claim.receivedAt)}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Responder a más tardar</dt><dd data-testid="claim-due">{dayLabel(dueDateOf(claim.dueAt))}</dd></div>
        {claim.respondedAt ? (
          <div className="flex justify-between gap-3"><dt className="text-muted">Respuesta escrita</dt><dd>{dateTime(claim.respondedAt)}{claim.answeredOnTime === false ? " (fuera de plazo)" : ""}{claim.respondedBy ? ` · ${claim.respondedBy}` : ""}</dd></div>
        ) : null}
        {claim.escalatedAt ? <div className="flex justify-between gap-3"><dt className="text-muted">Acudió a la ASEP</dt><dd>{dateTime(claim.escalatedAt)}</dd></div> : null}
      </dl>
      {claim.responseText ? <p className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-2 text-sm">{claim.responseText}</p> : null}
      {claim.responseUrl ? (
        <a href={claim.responseUrl} className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-brand hover:underline" target="_blank" rel="noreferrer">
          Ver la respuesta enviada
        </a>
      ) : null}
      {claim.noticesSent.length > 0 ? <p className="mt-2 text-xs text-muted">Avisos al equipo: {claim.noticesSent.map((s) => CLAIM_STAGE[s] ?? s).join(" · ")}</p> : null}

      {canEdit && claim.status === "abierto" ? (
        <ActionForm action={respondClaimAction} submitLabel="Registrar respuesta escrita" className="mt-4 space-y-3 border-t border-line pt-4">
          <input type="hidden" name="id" value={t.id} />
          <Field label="Respuesta enviada al cliente" htmlFor="claim-text" hint="El texto que le enviaste por escrito (WhatsApp o correo).">
            <Textarea id="claim-text" name="text" maxLength={4000} className="min-h-24" />
          </Field>
          <Field label="O el enlace del documento enviado" htmlFor="claim-url">
            <Input id="claim-url" name="url" type="url" inputMode="url" maxLength={500} placeholder="https://" />
          </Field>
        </ActionForm>
      ) : null}
      {canEdit && (claim.status === "abierto" || claim.status === "respondido") ? (
        <ActionForm action={escalateClaimAction} submitLabel="El cliente acudió a la ASEP" variant="secondary" className="mt-4 space-y-3 border-t border-line pt-4">
          <input type="hidden" name="id" value={t.id} />
          <Field label="Detalle (fecha, número del trámite)" htmlFor="claim-asep">
            <Input id="claim-asep" name="note" required minLength={3} maxLength={1000} />
          </Field>
        </ActionForm>
      ) : null}
      {canEdit && (claim.status === "respondido" || claim.status === "escalado_asep") ? (
        <ActionForm action={closeClaimAction} submitLabel="Cerrar reclamo" variant="ghost" className="mt-4 border-t border-line pt-4" confirm="¿Cerrar este reclamo?">
          <input type="hidden" name="id" value={t.id} />
        </ActionForm>
      ) : null}
    </Panel>
  );
}
