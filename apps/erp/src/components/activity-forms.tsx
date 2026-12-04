"use client";

import { Field, Input, Select, Textarea } from "@vijor/ui";
import { useState } from "react";

import { ActionForm } from "@/components/action-form";
import { addActivityAction, completeActivityAction, deleteActivityAction, rescheduleActivityAction } from "@/lib/actions";
import { ACTIVITY_KIND, ACTIVITY_OUTCOME, panamaInputValue } from "@/lib/format";

const TOUCH_KINDS = Object.entries(ACTIVITY_KIND).filter(([k]) => k !== "tarea");

/** Tomorrow 9:00 Panamá, the default date of a next step. */
function tomorrowNine(): string {
  const now = new Date();
  const local = new Date(now.getTime() - 5 * 3_600_000);
  local.setUTCDate(local.getUTCDate() + 1);
  local.setUTCHours(9, 0, 0, 0);
  return panamaInputValue(new Date(local.getTime() + 5 * 3_600_000));
}

function NextStepFields({ required }: { required: boolean }) {
  return (
    <fieldset className="space-y-3 rounded-lg border border-dashed border-line p-3">
      <legend className="px-1 text-sm font-semibold">Próximo paso {required ? "(obligatorio)" : ""}</legend>
      <Field label="Qué" htmlFor="nextKind">
        <Select id="nextKind" name="nextKind" defaultValue="llamada">
          {Object.entries(ACTIVITY_KIND).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Cuándo" htmlFor="nextAt"><Input id="nextAt" name="nextAt" type="datetime-local" defaultValue={tomorrowNine()} /></Field>
        <Field label="Detalle" htmlFor="nextSubject"><Input id="nextSubject" name="nextSubject" placeholder="Ej.: llamar al gerente, guion G3" /></Field>
      </div>
    </fieldset>
  );
}

/** "Registrar actividad" on a lead: what happened, how it went and the next step with a date (manual rules 1 and 2). */
export function ActivityForm({ leadId, open }: { leadId: string; open: boolean }) {
  const [kind, setKind] = useState("llamada");
  const isTask = kind === "tarea";
  return (
    <ActionForm action={addActivityAction} submitLabel={isTask ? "Agendar tarea" : "Registrar"} className="mt-3 space-y-3">
      <input type="hidden" name="leadId" value={leadId} />
      <input type="hidden" name="requireNext" value={open ? "1" : "0"} />
      <Field label="Tipo" htmlFor="kind">
        <Select id="kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          {[...TOUCH_KINDS, ["tarea", "Solo agendar una tarea"]].map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </Select>
      </Field>
      {isTask ? null : (
        <>
          <Field label="Resultado" htmlFor="outcome">
            <Select id="outcome" name="outcome" buttons="never" defaultValue="">
              <option value="">—</option>
              {Object.entries(ACTIVITY_OUTCOME).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </Select>
          </Field>
          <Field label="Notas" htmlFor="notes"><Textarea id="notes" name="notes" placeholder="Qué dijo, a quién te refirió, qué le interesa…" /></Field>
        </>
      )}
      {open || isTask ? <NextStepFields required={open && !isTask} /> : null}
    </ActionForm>
  );
}

export interface PendingTask {
  id: string;
  kind: string;
  subject: string | null;
  dueAt: string;
  leadId: string;
}

/** The buttons of one pending task: done (with how it went and the next step), move the date, delete. */
export function TaskActions({ task }: { task: PendingTask }) {
  const [mode, setMode] = useState<"none" | "done" | "move">("none");
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="pill border border-line bg-white" onClick={() => setMode(mode === "done" ? "none" : "done")}>Hecho</button>
        <button type="button" className="pill border border-line bg-white" onClick={() => setMode(mode === "move" ? "none" : "move")}>Reprogramar</button>
        <ActionForm action={deleteActivityAction} submitLabel="Eliminar" variant="ghost" confirm="¿Eliminar esta tarea?">
          <input type="hidden" name="id" value={task.id} />
          <input type="hidden" name="leadId" value={task.leadId} />
        </ActionForm>
      </div>
      {mode === "done" ? (
        <ActionForm action={completeActivityAction} submitLabel="Guardar" className="space-y-3 rounded-lg bg-slate-50 p-3">
          <input type="hidden" name="id" value={task.id} />
          <input type="hidden" name="leadId" value={task.leadId} />
          <Field label="Resultado" htmlFor={`o-${task.id}`}>
            <Select id={`o-${task.id}`} name="outcome" buttons="never" defaultValue="">
              <option value="">—</option>
              {Object.entries(ACTIVITY_OUTCOME).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </Select>
          </Field>
          <Field label="Notas" htmlFor={`n-${task.id}`}><Textarea id={`n-${task.id}`} name="notes" /></Field>
          <NextStepFields required={false} />
        </ActionForm>
      ) : null}
      {mode === "move" ? (
        <ActionForm action={rescheduleActivityAction} submitLabel="Mover" className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3">
          <input type="hidden" name="id" value={task.id} />
          <input type="hidden" name="leadId" value={task.leadId} />
          <Input name="dueAt" type="datetime-local" defaultValue={panamaInputValue(task.dueAt)} className="max-w-xs" />
        </ActionForm>
      ) : null}
    </div>
  );
}
