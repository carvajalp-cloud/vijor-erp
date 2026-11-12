"use client";

import { Button, Checkbox, Field, Input, Select, Textarea } from "@vijor/ui";
import { useActionState } from "react";

import { submitKeepingFields } from "@/components/action-form";
import { createTicketAction } from "@/lib/actions";
import { PRIORITY, TICKET_KIND } from "@/lib/format";

export interface NewTicketAccount {
  id: string;
  company: string;
  whatsapp: string | null;
  sites: { id: string; name: string; address: string; onsiteCoverage: boolean }[];
}

/** Kinds a person may open by hand (technical alerts and link outages come from Vijor NetOps, Phase 8). */
const MANUAL_KINDS = ["incidente", "solicitud", "mantenimiento"] as const;

/**
 * Step 2 of /tickets/new: the ticket itself. Kind and priority left on "Automático" are classified by mesa. A refused
 * creation (400, 409 account_not_synced, mesa down) keeps every field as typed; a created ticket redirects to its page.
 */
export function TicketNewForm({ account }: { account: NewTicketAccount | null }) {
  const [state, action, pending] = useActionState(createTicketAction, null);
  return (
    <form
      action={action}
      onSubmit={(e) => submitKeepingFields(e, action)}
      className="space-y-4 rounded-xl border border-line bg-white p-5"
      data-testid="new-ticket-form"
    >
      {account ? <input type="hidden" name="accountId" value={account.id} /> : null}
      <p className="text-sm text-muted">
        {account ? (
          <>
            Cliente: <span className="font-medium text-ink">{account.company}</span>
          </>
        ) : (
          "Ticket sin cliente: un prospecto, un número desconocido o un trabajo interno."
        )}
      </p>
      {account ? (
        <Field label="Sede" htmlFor="siteId">
          <Select id="siteId" name="siteId" defaultValue="">
            <option value="">Sin sede específica</option>
            {account.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.address}
                {s.onsiteCoverage ? "" : " (sin cobertura en sitio)"}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field label="Asunto" htmlFor="subject" required>
        <Input id="subject" name="subject" required minLength={3} maxLength={200} placeholder="Ej.: la impresora de recepción no imprime" />
      </Field>
      <Field label="Descripción" htmlFor="description">
        <Textarea id="description" name="description" maxLength={4000} placeholder="Lo que contó el cliente, desde cuándo pasa, qué ya se intentó…" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Tipo" htmlFor="kind">
          <Select id="kind" name="kind" defaultValue="">
            <option value="">Automático</option>
            {MANUAL_KINDS.map((k) => (
              <option key={k} value={k}>{TICKET_KIND[k] ?? k}</option>
            ))}
          </Select>
        </Field>
        <Field label="Prioridad" htmlFor="priority">
          <Select id="priority" name="priority" defaultValue="">
            <option value="">Automática</option>
            {Object.entries(PRIORITY).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="Canal" htmlFor="channel">
          <Select id="channel" name="channel" defaultValue="manual">
            <option value="manual">Manual</option>
            <option value="email">Correo</option>
            <option value="portal">Portal</option>
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Nombre del contacto" htmlFor="requesterName">
          <Input id="requesterName" name="requesterName" maxLength={120} autoComplete="off" />
        </Field>
        <Field label="WhatsApp del contacto" htmlFor="requesterPhone" hint="Ej.: 6123-4567">
          <Input id="requesterPhone" name="requesterPhone" type="tel" minLength={6} maxLength={30} autoComplete="off" />
        </Field>
        <Field label="Correo del contacto" htmlFor="requesterEmail">
          <Input id="requesterEmail" name="requesterEmail" type="email" autoComplete="off" />
        </Field>
      </div>
      <div>
        <label className="flex items-center gap-2 text-sm font-medium text-ink">
          <Checkbox name="notifyCustomer" className="mt-0" />
          Avisar al cliente por WhatsApp
        </label>
        <p className="ml-7 text-xs text-muted">
          {account
            ? `Le llega el número del ticket al contacto indicado o, si no lo indicas, al número de la cuenta${account.whatsapp ? ` (${account.whatsapp})` : ""}.`
            : "Le llega el número del ticket al número indicado arriba."}
        </p>
      </div>
      {state && !state.ok ? (
        <p className="text-sm text-red-600" role="alert">
          {state.message}
        </p>
      ) : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Creando…" : "Crear ticket"}
      </Button>
    </form>
  );
}
