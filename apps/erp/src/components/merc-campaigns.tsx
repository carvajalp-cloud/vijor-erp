import { Checkbox, Field, Input, Select } from "@vijor/ui";
import Link from "next/link";
import type { ReactNode } from "react";

import { ActionForm } from "@/components/action-form";
import { ACCOUNT_STATUS, ATTR_CHANNEL, CAMPAIGN_STATUS, CAMPAIGN_TONE, CHANNEL, HINT_NO_PROMISES, LEAD_SOURCE, LEAD_STAGE, NEED, segmentText } from "@/components/merc-ui";
import { Panel, Pill, ResultRows } from "@/components/ui";
import { createCampaignAction } from "@/lib/actions";
import { apiResult } from "@/lib/api";
import { dateTime } from "@/lib/format";
import type { CampaignView } from "@/lib/types";

function Checks({ name, options, idPrefix }: { name: string; options: Record<string, string>; idPrefix: string }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {Object.entries(options).map(([k, v]) => (
        <label key={k} htmlFor={`${idPrefix}-${k}`} className="flex items-center gap-2 text-sm">
          <Checkbox id={`${idPrefix}-${k}`} name={name} value={k} className="mt-0" />
          {v}
        </label>
      ))}
    </div>
  );
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      {children}
    </fieldset>
  );
}

/** The segment builder (§5.2 `SegmentDef`): leads or customer accounts, every filter optional. */
export function SegmentFields() {
  return (
    <div className="space-y-4 rounded-lg border border-line p-4">
      <Field label="Segmento" htmlFor="seg-kind" hint="Leads: personas que pidieron información. Clientes: cuentas con contrato.">
        <Select id="seg-kind" name="segmentKind" defaultValue="leads">
          <option value="leads">Leads</option>
          <option value="cuentas">Clientes</option>
        </Select>
      </Field>
      <Field label="La empresa empieza con" htmlFor="seg-prefix" hint="Opcional. Sirve para los dos tipos de segmento.">
        <Input id="seg-prefix" name="companyPrefix" maxLength={80} />
      </Field>
      <details open>
        <summary className="cursor-pointer text-sm font-semibold">Filtros de leads</summary>
        <div className="mt-3 space-y-3">
          <Group legend="Etapa"><Checks name="stages" options={LEAD_STAGE} idPrefix="seg-stage" /></Group>
          <Group legend="Necesidad"><Checks name="needs" options={NEED} idPrefix="seg-need" /></Group>
          <Group legend="Origen"><Checks name="sources" options={LEAD_SOURCE} idPrefix="seg-source" /></Group>
          <Group legend="Primer contacto"><Checks name="firstChannels" options={ATTR_CHANNEL} idPrefix="seg-ch" /></Group>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Creados desde" htmlFor="seg-from">
              <Input id="seg-from" name="createdFrom" type="date" />
            </Field>
            <Field label="Creados hasta" htmlFor="seg-to">
              <Input id="seg-to" name="createdTo" type="date" />
            </Field>
            <Field label="Llegaron por las campañas" htmlFor="seg-codes" hint="Códigos separados por comas.">
              <Input id="seg-codes" name="campaignCodes" maxLength={900} />
            </Field>
          </div>
        </div>
      </details>
      <details>
        <summary className="cursor-pointer text-sm font-semibold">Filtros de clientes</summary>
        <div className="mt-3 space-y-3">
          <Group legend="Estado de la cuenta"><Checks name="statuses" options={ACCOUNT_STATUS} idPrefix="seg-status" /></Group>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Soporte de TI" htmlFor="seg-support">
              <Select id="seg-support" name="withSupport" defaultValue="">
                <option value="">Con o sin soporte</option>
                <option value="si">Con soporte</option>
                <option value="no">Sin soporte</option>
              </Select>
            </Field>
            <Field label="Conecta" htmlFor="seg-conecta">
              <Select id="seg-conecta" name="withConecta" defaultValue="">
                <option value="">Con o sin Conecta</option>
                <option value="si">Con Conecta</option>
                <option value="no">Sin Conecta</option>
              </Select>
            </Field>
            <Field label="Planes" htmlFor="seg-plans" hint="Códigos separados por comas.">
              <Input id="seg-plans" name="planCodes" maxLength={440} />
            </Field>
          </div>
        </div>
      </details>
    </div>
  );
}

/** "Campañas": the list and the "Nueva campaña" form (code, name, channels, segment); messages go on the campaign page. */
export async function CampaignsTab() {
  const result = await apiResult<CampaignView[]>("mercadeo", "/campaigns");
  return (
    <section data-testid="tab-campanas" className="space-y-6">
      <ResultRows result={result} what="Mercadeo" empty="Todavía no hay campañas.">
        {(rows) => (
          <div className="overflow-x-auto rounded-xl border border-line bg-white">
            <table className="data" data-testid="campaigns-table">
              <thead>
                <tr>
                  <th>Campaña</th>
                  <th>Estado</th>
                  <th>Canales</th>
                  <th>Segmento</th>
                  <th>Programada</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/mercadeo/campanas/${c.id}`} className="text-brand hover:underline">{c.name}</Link>
                      <span className="block text-xs text-muted">{c.code}</span>
                    </td>
                    <td><Pill value={CAMPAIGN_TONE[c.status] ?? c.status} label={CAMPAIGN_STATUS[c.status] ?? c.status} /></td>
                    <td>{c.channels.map((ch) => CHANNEL[ch] ?? ch).join(", ")}</td>
                    <td className="text-xs">{segmentText(c.segment)}</td>
                    <td className="whitespace-nowrap">{c.scheduledAt ? dateTime(c.scheduledAt) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ResultRows>
      <Panel title="Nueva campaña" testId="new-campaign">
        <p className="mt-1 text-sm text-muted">{HINT_NO_PROMISES} Solo reciben la campaña las personas que aceptaron recibir mensajes.</p>
        <ActionForm action={createCampaignAction} submitLabel="Crear campaña" className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Código" htmlFor="c-code" hint="Minúsculas, números, - o _ (va en los enlaces como utm_campaign).">
              <Input id="c-code" name="code" required pattern="[a-z0-9][a-z0-9_\-]{2,40}" maxLength={41} />
            </Field>
            <Field label="Nombre" htmlFor="c-name">
              <Input id="c-name" name="name" required minLength={3} maxLength={120} />
            </Field>
          </div>
          <Group legend="Canales"><Checks name="channels" options={{ whatsapp: "WhatsApp", email: "Correo" }} idPrefix="c-ch" /></Group>
          <SegmentFields />
        </ActionForm>
      </Panel>
    </section>
  );
}
