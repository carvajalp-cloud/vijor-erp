import { Field, Input, Select, Textarea } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { Panel } from "@/components/ui";
import { chargeInvoiceAction, dunningPauseAction, manualPaymentAction, noticeEvidenceAction, pacRetryAction } from "@/lib/actions";
import { MANUAL_CHANNEL, money } from "@/lib/format";
import type { InvoiceDetail } from "@/lib/types";

const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Panama", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

function Hidden({ inv }: { inv: InvoiceDetail }) {
  return (
    <>
      <input type="hidden" name="id" value={inv.id} />
      <input type="hidden" name="accountId" value={inv.accountId} />
    </>
  );
}

/** The write actions of the invoice detail (WB roles: admin, contador; §10.1). The service decides; this only hides. */
export function InvoiceActions({ inv }: { inv: InvoiceDetail }) {
  const open = inv.status === "emitida" && Number(inv.balance) > 0;
  const pendingNotice = inv.dunningSteps.find((d) => d.step === "aviso_15" && !d.noticeSentAt);
  return (
    <div className="space-y-4" data-testid="invoice-actions">
      {open ? (
        <Panel title="Cobro">
          <ActionForm action={chargeInvoiceAction} submitLabel="Reintentar cobro" variant="secondary" className="mt-2">
            <Hidden inv={inv} />
          </ActionForm>
        </Panel>
      ) : null}
      {open ? (
        <Panel title="Registrar pago manual" testId="manual-payment">
          <ActionForm action={manualPaymentAction} submitLabel="Registrar pago manual" className="mt-3 space-y-3">
            <Hidden inv={inv} />
            <Field label="Monto" htmlFor="mp-amount">
              <Input id="mp-amount" name="amount" required inputMode="decimal" pattern="\d+(\.\d{1,2})?" defaultValue={inv.balance} />
            </Field>
            <Field label="Fecha" htmlFor="mp-date">
              <Input id="mp-date" name="paidAt" type="date" required defaultValue={today()} />
            </Field>
            <Field label="Referencia" htmlFor="mp-ref">
              <Input id="mp-ref" name="reference" required maxLength={80} />
            </Field>
            <Field label="Canal" htmlFor="mp-channel">
              <Select id="mp-channel" name="channel" defaultValue="transferencia">
                {Object.entries(MANUAL_CHANNEL).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </Field>
            <details>
              <summary className="cursor-pointer text-sm font-medium text-brand">Retención de ITBMS</summary>
              <div className="mt-2 space-y-3">
                <Field label="Retención de ITBMS" htmlFor="mp-wh">
                  <Input id="mp-wh" name="withholdingAmount" inputMode="decimal" pattern="\d+(\.\d{1,2})?" />
                </Field>
                <Field label="Número de certificado" htmlFor="mp-cert">
                  <Input id="mp-cert" name="withholdingCertificate" maxLength={80} />
                </Field>
                {inv.maxWithholding !== undefined ? <p className="text-xs text-muted">Máximo: {money(inv.maxWithholding)} (50 % del ITBMS pendiente).</p> : null}
              </div>
            </details>
          </ActionForm>
        </Panel>
      ) : null}
      {pendingNotice ? (
        <Panel title="Registrar constancia de aviso" testId="notice-evidence">
          <p className="mt-1 text-xs text-muted">Úsalo solo si confirmaste que el aviso de suspensión le llegó al cliente por un canal cuyo mensaje falló.</p>
          <ActionForm action={noticeEvidenceAction} submitLabel="Registrar constancia de aviso" variant="secondary" className="mt-3 space-y-3">
            <Hidden inv={inv} />
            <Field label="Canal" htmlFor="ne-channel">
              <Select id="ne-channel" name="channel" defaultValue={pendingNotice.noticeChannels.whatsapp ? "email" : "whatsapp"}>
                <option value="whatsapp">WhatsApp</option>
                <option value="email">Correo</option>
              </Select>
            </Field>
            <Field label="Nota" htmlFor="ne-note">
              <Textarea id="ne-note" name="note" required minLength={5} maxLength={300} className="min-h-20" />
            </Field>
          </ActionForm>
        </Panel>
      ) : null}
      {inv.status === "rechazada" ? (
        <Panel title="Facturación electrónica">
          <ActionForm action={pacRetryAction} submitLabel="Reenviar a la DGI" variant="secondary" className="mt-2">
            <Hidden inv={inv} />
          </ActionForm>
        </Panel>
      ) : null}
      {open ? (
        <Panel title="Cobranza">
          {inv.dunningPaused ? (
            <ActionForm action={dunningPauseAction} submitLabel="Reanudar cobranza" variant="secondary" className="mt-2">
              <Hidden inv={inv} />
              <input type="hidden" name="paused" value="false" />
              <p className="text-sm text-muted">Pausada{inv.dunningPauseReason ? `: ${inv.dunningPauseReason}` : ""}</p>
            </ActionForm>
          ) : (
            <ActionForm action={dunningPauseAction} submitLabel="Pausar cobranza" variant="ghost" className="mt-2 space-y-2">
              <Hidden inv={inv} />
              <input type="hidden" name="paused" value="true" />
              <Field label="Motivo" htmlFor="dp-reason">
                <Input id="dp-reason" name="reason" required minLength={5} maxLength={300} />
              </Field>
            </ActionForm>
          )}
        </Panel>
      ) : null}
    </div>
  );
}
