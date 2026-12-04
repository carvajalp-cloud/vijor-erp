"use client";

import { Field, Input, Select, Textarea } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { updateLeadAction } from "@/lib/actions";
import { PRIORITY_LABEL, PROSPECT_SOURCE } from "@/lib/format";

export interface LeadCard {
  id: string;
  contactRole: string | null;
  ruc: string | null;
  sector: string | null;
  employees: number | null;
  sites: number | null;
  province: string | null;
  linkedinUrl: string | null;
  website: string | null;
  signal: string | null;
  signalAt: string | null;
  prospectSource: string | null;
  priority: number | null;
  estimatedValue: string | null;
}

/** Manual "Ficha de empresa / contacto": rubro, tamaño, señal, fuente, prioridad, cargo, LinkedIn. */
export function LeadCardForm({ lead }: { lead: LeadCard }) {
  return (
    <ActionForm action={updateLeadAction} submitLabel="Guardar ficha" variant="secondary" resetOnSuccess={false} className="mt-3 space-y-3">
      <input type="hidden" name="id" value={lead.id} />
      <input type="hidden" name="card" value="1" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Cargo del contacto" htmlFor="contactRole"><Input id="contactRole" name="contactRole" defaultValue={lead.contactRole ?? ""} /></Field>
        <Field label="LinkedIn" htmlFor="linkedinUrl"><Input id="linkedinUrl" name="linkedinUrl" defaultValue={lead.linkedinUrl ?? ""} placeholder="linkedin.com/in/…" /></Field>
        <Field label="Rubro" htmlFor="sector"><Input id="sector" name="sector" defaultValue={lead.sector ?? ""} placeholder="Ferretería, clínica, logística…" /></Field>
        <Field label="RUC" htmlFor="ruc"><Input id="ruc" name="ruc" defaultValue={lead.ruc ?? ""} /></Field>
        <Field label="Empleados" htmlFor="employees"><Input id="employees" name="employees" type="number" min={0} defaultValue={lead.employees ?? ""} /></Field>
        <Field label="Sedes" htmlFor="sites"><Input id="sites" name="sites" type="number" min={0} defaultValue={lead.sites ?? ""} /></Field>
        <Field label="Provincia" htmlFor="province"><Input id="province" name="province" defaultValue={lead.province ?? ""} /></Field>
        <Field label="Sitio web" htmlFor="website"><Input id="website" name="website" defaultValue={lead.website ?? ""} /></Field>
        <Field label="Valor estimado (US$)" htmlFor="estimatedValue"><Input id="estimatedValue" name="estimatedValue" inputMode="decimal" defaultValue={lead.estimatedValue ?? ""} /></Field>
        <Field label="Fecha de la señal" htmlFor="signalAt"><Input id="signalAt" name="signalAt" type="date" defaultValue={lead.signalAt ? new Date(new Date(lead.signalAt).getTime() - 5 * 3_600_000).toISOString().slice(0, 10) : ""} /></Field>
      </div>
      <Field label="Señal (qué está pasando)" htmlFor="signal"><Textarea id="signal" name="signal" defaultValue={lead.signal ?? ""} className="min-h-16" placeholder="Abrió sucursal, está contratando, tuvo un incidente…" /></Field>
      <Field label="Fuente" htmlFor="prospectSource">
        <Select id="prospectSource" name="prospectSource" buttons="never" defaultValue={lead.prospectSource ?? ""}>
          <option value="">—</option>
          {Object.entries(PROSPECT_SOURCE).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </Select>
      </Field>
      <Field label="Prioridad" htmlFor="priority">
        <Select id="priority" name="priority" defaultValue={lead.priority ? String(lead.priority) : ""}>
          <option value="">Sin prioridad</option>
          {Object.entries(PRIORITY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </Select>
      </Field>
    </ActionForm>
  );
}
