"use client";

import { Button, Field, Input, Select, Textarea } from "@vijor/ui";
import { useActionState } from "react";

import { submitKeepingFields } from "@/components/action-form";
import { PageHeader } from "@/components/ui";
import { createLeadAction } from "@/lib/actions";

export default function NewLeadPage() {
  const [state, action, pending] = useActionState(createLeadAction, null);
  return (
    <div className="max-w-2xl">
      <PageHeader title="Nuevo lead" subtitle="Llegó por teléfono, correo o en persona" />
      {/* a refused lead keeps what was typed; a created one redirects to its page */}
      <form action={action} onSubmit={(e) => submitKeepingFields(e, action)} className="space-y-4 rounded-xl border border-line bg-white p-5" data-testid="new-lead-form">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre" htmlFor="name" required><Input id="name" name="name" required /></Field>
          <Field label="Empresa" htmlFor="company"><Input id="company" name="company" /></Field>
          <Field label="WhatsApp / teléfono" htmlFor="phone"><Input id="phone" name="phone" type="tel" /></Field>
          <Field label="Correo" htmlFor="email"><Input id="email" name="email" type="email" /></Field>
          <Field label="Necesidad" htmlFor="need">
            <Select id="need" name="need" defaultValue="soporte">
              <option value="internet">Internet</option><option value="soporte">Soporte TI</option><option value="combo">Internet y soporte</option><option value="otros">Otro</option>
            </Select>
          </Field>
          <Field label="Origen" htmlFor="source">
            <Select id="source" name="source" defaultValue="manual">
              <option value="manual">Manual</option><option value="whatsapp">WhatsApp</option><option value="email">Correo</option>
            </Select>
          </Field>
          <Field label="Usuarios (aprox.)" htmlFor="users"><Input id="users" name="users" type="number" min={1} /></Field>
        </div>
        <Field label="Notas" htmlFor="message"><Textarea id="message" name="message" /></Field>
        {state && !state.ok ? <p className="text-sm text-red-600">{state.message}</p> : null}
        <Button type="submit" disabled={pending}>{pending ? "Guardando…" : "Crear lead"}</Button>
      </form>
    </div>
  );
}
