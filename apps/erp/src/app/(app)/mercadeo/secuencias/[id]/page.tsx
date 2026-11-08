import { Field, Input, Select, Textarea, buttonClasses } from "@vijor/ui";
import Link from "next/link";
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { ActionForm } from "@/components/action-form";
import { CHANNEL, ENROLLMENT_STATUS, HINT_WA_TEMPLATE, STOP_REASON, TRIGGER } from "@/components/merc-ui";
import { PageHeader, Panel, Pill, ResultRows, ServiceProblem } from "@/components/ui";
import { saveStepAction, setSequenceActiveAction, stopEnrollmentAction } from "@/lib/actions";
import { apiResult } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { isUuid } from "@/lib/params";
import { MERC, hasRole } from "@/lib/roles";
import type { EnrollmentView, SequenceStep, SequenceView } from "@/lib/types";

const PLACEHOLDERS_SEQ = "Puedes usar {{nombre}}, {{empresa}} y, en el recordatorio de cotización, {{cotizacion}}, {{enlace}} y {{vence}}. El pie con la opción de baja se agrega solo.";
const ENROLLMENT_TONE: Record<string, string> = { activa: "en_curso", completada: "cerrado", detenida: "pausado" };

function StepView({ step }: { step: SequenceStep }) {
  return (
    <div className="mt-2 space-y-1 text-sm">
      <p className="text-muted">+{step.delayHours} h · {CHANNEL[step.channel] ?? step.channel}{step.waTemplateName ? ` · plantilla ${step.waTemplateName}` : ""}</p>
      <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3"><span className="text-xs text-muted">WhatsApp</span><br />{step.body}</p>
      {step.subject || step.emailBody ? (
        <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3">
          <span className="text-xs text-muted">Correo{step.subject ? ` · ${step.subject}` : ""}</span>
          <br />
          {step.emailBody ?? step.body}
        </p>
      ) : null}
    </div>
  );
}

function StepForm({ id, step }: { id: string; step: SequenceStep }) {
  const k = `s${step.ordinal}`;
  return (
    <ActionForm action={saveStepAction} submitLabel="Guardar paso" variant="secondary" resetOnSuccess={false} className="mt-3 space-y-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="ordinal" value={step.ordinal} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Horas después de la inscripción" htmlFor={`${k}-delay`}>
          <Input id={`${k}-delay`} name="delayHours" type="number" min={1} max={720} required defaultValue={step.delayHours} />
        </Field>
        <Field label="Canal" htmlFor={`${k}-channel`}>
          <Select id={`${k}-channel`} name="channel" defaultValue={step.channel}>
            {Object.entries(CHANNEL).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Mensaje por WhatsApp" htmlFor={`${k}-body`} hint={PLACEHOLDERS_SEQ}>
        <Textarea id={`${k}-body`} name="body" required maxLength={1000} defaultValue={step.body} />
      </Field>
      <Field label="Asunto del correo" htmlFor={`${k}-subject`}>
        <Input id={`${k}-subject`} name="subject" maxLength={200} defaultValue={step.subject ?? ""} />
      </Field>
      <Field label="Mensaje por correo" htmlFor={`${k}-email`}>
        <Textarea id={`${k}-email`} name="emailBody" maxLength={8000} defaultValue={step.emailBody ?? ""} />
      </Field>
      <p className="text-xs text-muted">{HINT_WA_TEMPLATE}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Plantilla aprobada por Meta (opcional)" htmlFor={`${k}-tpl`}>
          <Input id={`${k}-tpl`} name="waTemplateName" pattern="[a-z0-9_]{1,512}" defaultValue={step.waTemplateName ?? ""} />
        </Field>
        <Field label="Idioma de la plantilla" htmlFor={`${k}-lang`}>
          <Input id={`${k}-lang`} name="waTemplateLanguage" maxLength={10} defaultValue={step.waTemplateLanguage ?? "es"} />
        </Field>
      </div>
    </ActionForm>
  );
}

/** A follow-up sequence (§13.3): steps (edit: admin), state and enrolments with "Detener" and "Respondió por correo". */
export default async function SequencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const session = await auth();
  const roles = session?.roles ?? [];
  if (!hasRole(roles, MERC)) return <ServiceProblem what="Mercadeo" status={403} />;
  const isAdmin = roles.includes("admin");
  const [r, enrollments] = await Promise.all([
    apiResult<SequenceView>("mercadeo", `/sequences/${id}`),
    apiResult<EnrollmentView[]>("mercadeo", `/sequences/${id}/enrollments`),
  ]);
  if (!r.ok) {
    if (r.status === 404) notFound();
    return <ServiceProblem what="Mercadeo" status={r.status} />;
  }
  const s = r.data;
  return (
    <div className="space-y-6">
      <PageHeader
        title={s.name}
        subtitle={`Se inicia con: ${TRIGGER[s.trigger] ?? s.trigger} · hasta ${s.maxDays} días`}
        actions={<Pill value={s.active ? "activo" : "pausado"} label={s.active ? "Activa" : "Inactiva"} />}
      />
      {isAdmin ? (
        <ActionForm
          action={setSequenceActiveAction}
          submitLabel={s.active ? "Desactivar" : "Activar"}
          variant="secondary"
          {...(s.active ? { confirm: "Al desactivarla se detienen todos sus seguimientos en curso." } : {})}
        >
          <input type="hidden" name="id" value={s.id} />
          <input type="hidden" name="active" value={s.active ? "false" : "true"} />
        </ActionForm>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
        {s.steps.map((st) => (
          <Panel key={st.ordinal} title={`Paso ${st.ordinal}`} testId={`step-${st.ordinal}`}>
            <StepView step={st} />
            {isAdmin ? (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-medium text-brand">Editar paso</summary>
                <StepForm id={s.id} step={st} />
              </details>
            ) : null}
          </Panel>
        ))}
      </div>
      <Panel title="Inscripciones" testId="enrollments">
        <ResultRows result={enrollments} what="Mercadeo" empty="Nadie está inscrito en esta secuencia." limit={500}>
          {(rows) => (
            <div className="mt-3 overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th>Lead</th>
                    <th>Estado</th>
                    <th>Paso</th>
                    <th>Próximo envío</th>
                    <th>Inscrito</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <Link href={`/leads/${e.leadId}`} className="text-brand hover:underline">{e.name ?? "Lead"}</Link>
                        {e.company ? <span className="block text-xs text-muted">{e.company}</span> : null}
                      </td>
                      <td>
                        <Pill value={ENROLLMENT_TONE[e.status] ?? e.status} label={ENROLLMENT_STATUS[e.status] ?? e.status} />
                        {e.stopReason ? <span className="block text-xs text-muted">{STOP_REASON[e.stopReason] ?? e.stopReason}</span> : null}
                      </td>
                      <td>{e.currentStep} de {s.steps.length}</td>
                      <td className="whitespace-nowrap">{e.nextAt ? dateTime(e.nextAt) : "—"}</td>
                      <td className="whitespace-nowrap">{dateTime(e.enrolledAt)}</td>
                      <td className="min-w-48">
                        {e.status === "activa" ? (
                          <div className="flex flex-wrap gap-2">
                            <ActionForm action={stopEnrollmentAction} submitLabel="Detener" variant="ghost">
                              <input type="hidden" name="id" value={e.id} />
                              <input type="hidden" name="sequenceId" value={s.id} />
                              <input type="hidden" name="reason" value="manual" />
                            </ActionForm>
                            <ActionForm action={stopEnrollmentAction} submitLabel="Respondió por correo" variant="ghost">
                              <input type="hidden" name="id" value={e.id} />
                              <input type="hidden" name="sequenceId" value={s.id} />
                              <input type="hidden" name="reason" value="respondio" />
                            </ActionForm>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ResultRows>
      </Panel>
      <Link href="/mercadeo?tab=secuencias" className={buttonClasses("ghost", "sm")}>← Volver a secuencias</Link>
    </div>
  );
}
