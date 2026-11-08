import { Field, Input, Textarea, buttonClasses } from "@vijor/ui";
import Link from "next/link";
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { ActionForm } from "@/components/action-form";
import {
  CAMPAIGN_STATUS,
  CAMPAIGN_TONE,
  CHANNEL,
  EXCLUSION,
  HINT_NO_PROMISES,
  HINT_PLACEHOLDERS,
  HINT_WA_TEMPLATE,
  SEND_STATUS,
  SKIP_REASON,
  segmentText,
} from "@/components/merc-ui";
import { Banner, PageHeader, Panel, Pill, ResultRows, ServiceProblem } from "@/components/ui";
import { approveCampaignAction, cancelCampaignAction, saveCampaignMessageAction, scheduleCampaignAction } from "@/lib/actions";
import { ApiError, api, apiResult } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { type SearchParams, isUuid, one } from "@/lib/params";
import { MERC, hasRole } from "@/lib/roles";
import type { CampaignDetail, CampaignMessage, CampaignPreview, CampaignRecipient, MessageChannel } from "@/lib/types";

type PreviewResult = { ok: true; data: CampaignPreview } | { ok: false; message: string };

/** `POST /campaigns/:id/preview` has no side effect: the page asks for it when shown ("Vista previa", approval). */
async function preview(id: string): Promise<PreviewResult> {
  try {
    return { ok: true, data: await api<CampaignPreview>("mercadeo", `/campaigns/${id}/preview`, { method: "POST", body: {} }) };
  } catch (err) {
    const first = err instanceof ApiError ? err.errors[0] : undefined;
    return { ok: false, message: first?.code ? first.message : "No pudimos calcular la vista previa en este momento." };
  }
}

function MessageForm({ id, channel, msg, editable }: { id: string; channel: MessageChannel; msg: CampaignMessage | undefined; editable: boolean }) {
  if (!editable) {
    return (
      <div className="mt-2 space-y-1 text-sm">
        {msg?.subject ? <p><span className="text-muted">Asunto:</span> {msg.subject}</p> : null}
        {msg ? <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{msg.body}</p> : <p className="text-muted">Sin mensaje.</p>}
        {msg?.waTemplateName ? <p className="text-xs text-muted">Plantilla de Meta: {msg.waTemplateName} ({msg.waTemplateLanguage ?? "es"})</p> : null}
      </div>
    );
  }
  return (
    <ActionForm action={saveCampaignMessageAction} submitLabel="Guardar mensaje" variant="secondary" resetOnSuccess={false} className="mt-3 space-y-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="channel" value={channel} />
      {channel === "email" ? (
        <Field label="Asunto" htmlFor={`m-${channel}-subject`}>
          <Input id={`m-${channel}-subject`} name="subject" required maxLength={200} defaultValue={msg?.subject ?? ""} />
        </Field>
      ) : null}
      <Field label="Mensaje" htmlFor={`m-${channel}-body`} hint={HINT_PLACEHOLDERS}>
        <Textarea id={`m-${channel}-body`} name="body" required maxLength={channel === "whatsapp" ? 1000 : 8000} defaultValue={msg?.body ?? ""} />
      </Field>
      {channel === "whatsapp" ? (
        <>
          <p className="text-xs text-muted">{HINT_WA_TEMPLATE}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Plantilla aprobada por Meta (opcional)" htmlFor={`m-${channel}-tpl`}>
              <Input id={`m-${channel}-tpl`} name="waTemplateName" pattern="[a-z0-9_]{1,512}" defaultValue={msg?.waTemplateName ?? ""} />
            </Field>
            <Field label="Idioma de la plantilla" htmlFor={`m-${channel}-lang`}>
              <Input id={`m-${channel}-lang`} name="waTemplateLanguage" maxLength={10} defaultValue={msg?.waTemplateLanguage ?? "es"} />
            </Field>
          </div>
        </>
      ) : null}
    </ActionForm>
  );
}

function Counts({ title, data, labels }: { title: string; data: Record<string, number>; labels: Record<string, string> }) {
  const entries = Object.entries(data).filter(([, n]) => n > 0);
  return (
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {entries.length === 0 ? (
        <p className="text-sm text-muted">—</p>
      ) : (
        <ul className="mt-1 text-sm">
          {entries.map(([k, n]) => (
            <li key={k}>{labels[k] ?? k}: {n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A campaign (§13.3): messages per channel, preview with warnings, approval (admin), schedule, cancel, counts, sends. */
export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!isUuid(id)) notFound();
  const session = await auth();
  const roles = session?.roles ?? [];
  if (!hasRole(roles, MERC)) return <ServiceProblem what="Mercadeo" status={403} />;
  const isAdmin = roles.includes("admin");
  const r = await apiResult<CampaignDetail>("mercadeo", `/campaigns/${id}`);
  if (!r.ok) {
    if (r.status === 404) notFound();
    return <ServiceProblem what="Mercadeo" status={r.status} />;
  }
  const c = r.data;
  const draft = c.status === "borrador";
  const showPreview = one(sp["vista"]) === "1" || (draft && isAdmin);
  const pv = showPreview ? await preview(id) : null;
  const open = c.status !== "terminada" && c.status !== "cancelada";
  const sends = c.status === "enviando" || c.status === "terminada" || c.status === "cancelada" ? await apiResult<CampaignRecipient[]>("mercadeo", `/campaigns/${id}/sends`) : null;
  return (
    <div className="space-y-6">
      <PageHeader
        title={c.name}
        subtitle={`${c.code} · ${c.channels.map((ch) => CHANNEL[ch] ?? ch).join(" y ")} · ${segmentText(c.segment)}`}
        actions={<Pill value={CAMPAIGN_TONE[c.status] ?? c.status} label={CAMPAIGN_STATUS[c.status] ?? c.status} />}
      />
      <p className="text-sm text-muted">{HINT_NO_PROMISES}</p>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {c.channels.map((ch) => (
            <Panel key={ch} title={`Mensaje por ${CHANNEL[ch] ?? ch}`} testId={`message-${ch}`}>
              <MessageForm id={c.id} channel={ch} msg={c.messages.find((m) => m.channel === ch)} editable={draft} />
            </Panel>
          ))}
          <Panel title="Vista previa" testId="campaign-preview">
            {pv === null ? (
              <Link href={`/mercadeo/campanas/${c.id}?vista=1`} className={`${buttonClasses("secondary", "sm")} mt-3`}>Vista previa</Link>
            ) : !pv.ok ? (
              <p className="mt-2 text-sm text-red-600">{pv.message}</p>
            ) : (
              <div className="mt-3 space-y-3 text-sm">
                <p>Recibirían la campaña ahora: WhatsApp {pv.data.audience.whatsapp} · Correo {pv.data.audience.email}</p>
                <Counts title="Excluidos" data={pv.data.excluded} labels={EXCLUSION} />
                {pv.data.sample.whatsapp ? (
                  <div>
                    <h3 className="text-sm font-semibold">Así se ve por WhatsApp</h3>
                    <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{pv.data.sample.whatsapp.body}</p>
                  </div>
                ) : null}
                {pv.data.sample.email ? (
                  <div>
                    <h3 className="text-sm font-semibold">Así se ve por correo</h3>
                    {pv.data.sample.email.subject ? <p className="mt-1"><span className="text-muted">Asunto:</span> {pv.data.sample.email.subject}</p> : null}
                    <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{pv.data.sample.email.body}</p>
                  </div>
                ) : null}
                {pv.data.warnings.length > 0 ? (
                  <Banner tone="warning" testId="preview-warnings">
                    <p className="font-semibold">Revisa antes de aprobar:</p>
                    <ul className="mt-1 list-disc pl-5">
                      {pv.data.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </Banner>
                ) : null}
                <Link href={`/mercadeo/campanas/${c.id}?vista=1`} className="text-brand hover:underline">Actualizar vista previa</Link>
              </div>
            )}
          </Panel>
          {sends ? (
            <Panel title="Envíos" testId="campaign-sends">
              <ResultRows result={sends} what="Mercadeo" empty="Todavía no hay destinatarios." limit={500}>
                {(rows) => (
                  <div className="mt-3 overflow-x-auto">
                    <table className="data">
                      <thead>
                        <tr>
                          <th>Contacto</th>
                          <th>Canal</th>
                          <th>Estado</th>
                          <th>Enviado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((x) => (
                          <tr key={`${x.contactPointId}-${x.channel}`}>
                            <td>{x.name ?? x.address}{x.company ? <span className="block text-xs text-muted">{x.company}</span> : null}</td>
                            <td>{CHANNEL[x.channel] ?? x.channel}</td>
                            <td>
                              {!x.eligible ? EXCLUSION[x.exclusion ?? ""] ?? x.exclusion ?? "Excluido" : x.status ? SEND_STATUS[x.status] ?? x.status : "Pendiente"}
                              {x.skipReason ? <span className="block text-xs text-muted">{SKIP_REASON[x.skipReason] ?? x.skipReason}</span> : null}
                              {x.error ? <span className="block text-xs text-red-600">{x.error}</span> : null}
                            </td>
                            <td className="whitespace-nowrap">{x.sentAt ? dateTime(x.sentAt) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </ResultRows>
            </Panel>
          ) : null}
        </div>
        <aside className="space-y-6">
          <Panel title="Estado" testId="campaign-state">
            <dl className="mt-2 space-y-1 text-sm">
              {c.approvedAt ? <div><dt className="inline text-muted">Aprobada: </dt><dd className="inline">{dateTime(c.approvedAt)}{c.approvedBy ? ` · ${c.approvedBy}` : ""}</dd></div> : null}
              {c.scheduledAt ? <div><dt className="inline text-muted">Programada: </dt><dd className="inline">{dateTime(c.scheduledAt)}</dd></div> : null}
              {c.startedAt ? <div><dt className="inline text-muted">Empezó: </dt><dd className="inline">{dateTime(c.startedAt)}</dd></div> : null}
              {c.finishedAt ? <div><dt className="inline text-muted">Terminó: </dt><dd className="inline">{dateTime(c.finishedAt)}</dd></div> : null}
              <div><dt className="inline text-muted">Destinatarios: </dt><dd className="inline">{c.counts.recipients}</dd></div>
            </dl>
            <div className="mt-3 space-y-3">
              <Counts title="Envíos" data={c.counts.sends} labels={SEND_STATUS} />
              <Counts title="Motivos de exclusión" data={c.counts.exclusions} labels={EXCLUSION} />
              <Counts title="Omitidos" data={c.counts.skipped} labels={SKIP_REASON} />
            </div>
          </Panel>
          {draft && isAdmin ? (
            <Panel title="Aprobar" testId="campaign-approve">
              {pv?.ok && pv.data.warnings.length > 0 ? (
                <div className="mt-2 text-sm">
                  <p className="font-semibold">Revisa antes de aprobar:</p>
                  <ul className="list-disc pl-5">
                    {pv.data.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <ActionForm action={approveCampaignAction} submitLabel="Aprobar" confirm="Al aprobar, el segmento y los textos ya no se pueden cambiar.">
                <input type="hidden" name="id" value={c.id} />
              </ActionForm>
            </Panel>
          ) : null}
          {c.status === "aprobada" ? (
            <Panel title="Programar" testId="campaign-schedule">
              <ActionForm action={scheduleCampaignAction} submitLabel="Programar" className="mt-2">
                <input type="hidden" name="id" value={c.id} />
                <Field label="Fecha y hora (Panamá)" htmlFor="c-at" hint="Fuera del horario de envío, los mensajes salen al iniciar el siguiente horario.">
                  <Input id="c-at" name="at" type="datetime-local" required />
                </Field>
              </ActionForm>
            </Panel>
          ) : null}
          {open ? (
            <Panel title="Cancelar" testId="campaign-cancel">
              <ActionForm action={cancelCampaignAction} submitLabel="Cancelar campaña" variant="secondary" confirm="¿Cancelar la campaña? Los envíos pendientes no saldrán.">
                <input type="hidden" name="id" value={c.id} />
              </ActionForm>
            </Panel>
          ) : null}
          <Link href="/mercadeo?tab=campanas" className={buttonClasses("ghost", "sm")}>← Volver a campañas</Link>
        </aside>
      </div>
    </div>
  );
}
