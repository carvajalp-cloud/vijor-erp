"use client";

import { Field, Input, Select, Textarea } from "@vijor/ui";
import { useState } from "react";

import { ActionForm } from "@/components/action-form";
import { addNoteAction, updateLeadAction } from "@/lib/actions";
import { FUNNEL, LOST_REASON, STAGES } from "@/lib/format";

export interface TeamMember {
  ownerId: string;
  name: string;
  active: boolean;
}

/** Stage, funnel step, owner, lost reason and notes — the salesperson's controls on a lead. */
export function LeadPanel({ id, stage, ownerId, ownerName, funnelStep, open, team = [] }: { id: string; stage: string; ownerId: string | null; ownerName?: string | null | undefined; funnelStep?: string | null | undefined; open: boolean; team?: TeamMember[] | undefined }) {
  const [nextStage, setNextStage] = useState(stage);
  const known = team.filter((t) => t.active);
  return (
    <div className="space-y-6">
      {stage === "spam" ? (
        <div className="rounded-xl border border-line bg-white p-5">
          <h2 className="font-bold">Marcado como spam</h2>
          <p className="mt-1 text-sm text-muted">No aparece en la lista ni en los números.</p>
          <ActionForm action={updateLeadAction} submitLabel="No es spam" variant="secondary" className="mt-3">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="stage" value="nuevo" />
          </ActionForm>
        </div>
      ) : null}
      {open ? (
        <div className="rounded-xl border border-line bg-white p-5">
          <h2 className="font-bold">Pipeline</h2>
          <p className="mt-1 text-sm text-muted">Responsable: {ownerName ?? ownerId ?? "sin asignar"}</p>
          <ActionForm action={updateLeadAction} submitLabel="Asignármelo" variant="ghost" className="mt-2">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="assignToMe" value="1" />
          </ActionForm>
          <ActionForm action={updateLeadAction} submitLabel="Guardar" className="mt-3 space-y-3" resetOnSuccess={false}>
            <input type="hidden" name="id" value={id} />
            <Field label="Paso del embudo" htmlFor="funnelStep">
              <Select id="funnelStep" name="funnelStep" buttons="never" defaultValue={funnelStep ?? ""}>
                <option value="">—</option>
                {Object.entries(FUNNEL).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </Field>
            <Field label="Etapa" htmlFor="stage">
              <Select id="stage" name="stage" value={nextStage} onChange={(e) => setNextStage(e.target.value)} data-testid="stage-select">
                {Object.entries(STAGES).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </Field>
            {known.length > 0 ? (
              <Field label="Responsable" htmlFor="ownerId">
                <Select id="ownerId" name="ownerId" buttons="never" defaultValue={ownerId ?? ""}>
                  <option value="">Sin asignar</option>
                  {known.map((t) => (
                    <option key={t.ownerId} value={t.ownerId}>{t.name}</option>
                  ))}
                  {ownerId && !known.some((t) => t.ownerId === ownerId) ? <option value={ownerId}>{ownerName ?? ownerId}</option> : null}
                </Select>
              </Field>
            ) : null}
            {nextStage === "perdido" ? (
              <>
                <Field label="Motivo" htmlFor="lostReasonCode">
                  <Select id="lostReasonCode" name="lostReasonCode" buttons="never" defaultValue="no_responde">
                    {Object.entries(LOST_REASON).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Detalle del motivo" htmlFor="lostReason">
                  <Input id="lostReason" name="lostReason" placeholder="Ej.: 5 toques sin respuesta" />
                </Field>
              </>
            ) : null}
          </ActionForm>
          <ActionForm action={updateLeadAction} submitLabel="Es spam" variant="secondary" className="mt-4 border-t border-line pt-4" confirm="¿Es spam? Sale de la lista y de los números, y no vuelve a entrar correo de ese remitente.">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="stage" value="spam" />
            <p className="text-xs text-muted">Sale de la lista y de los números. No cuenta como perdido.</p>
          </ActionForm>
        </div>
      ) : null}
      <div className="rounded-xl border border-line bg-white p-5">
        <h2 className="font-bold">Nota</h2>
        <ActionForm action={addNoteAction} submitLabel="Agregar nota" variant="secondary" className="mt-3">
          <input type="hidden" name="id" value={id} />
          <Textarea name="text" required placeholder="Lo que conversaste, acuerdos, próximos pasos…" data-testid="note-text" />
        </ActionForm>
      </div>
    </div>
  );
}
