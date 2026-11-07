"use client";

import { Field, Input, Select, Textarea } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { addNoteAction, updateLeadAction } from "@/lib/actions";
import { STAGES } from "@/lib/format";

/** Stage / owner / lost reason and notes — the salesperson's controls on a lead. */
export function LeadPanel({ id, stage, ownerId, open }: { id: string; stage: string; ownerId: string | null; open: boolean }) {
  return (
    <div className="space-y-6">
      {open ? (
        <div className="rounded-xl border border-line bg-white p-5">
          <h2 className="font-bold">Pipeline</h2>
          <ActionForm action={updateLeadAction} submitLabel="Guardar" className="mt-3 space-y-3" resetOnSuccess={false}>
            <input type="hidden" name="id" value={id} />
            <Field label="Etapa" htmlFor="stage">
              <Select id="stage" name="stage" defaultValue={stage} data-testid="stage-select">
                {Object.entries(STAGES).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </Field>
            <Field label="Responsable (usuario)" htmlFor="ownerId">
              <Input id="ownerId" name="ownerId" defaultValue={ownerId ?? ""} placeholder="correo o usuario de Keycloak" />
            </Field>
            <Field label="Motivo si se pierde" htmlFor="lostReason">
              <Input id="lostReason" name="lostReason" placeholder="solo si pasa a Perdido" />
            </Field>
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
