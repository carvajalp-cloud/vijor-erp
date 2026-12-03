"use client";

import { Button, Field, Input } from "@vijor/ui";
import Link from "next/link";
import { useActionState, useState } from "react";

import { submitKeepingFields } from "@/components/action-form";
import { PageHeader } from "@/components/ui";
import { createCustomerAction } from "@/lib/actions";

/** A big tap target for a yes/no choice (phone first: no tiny checkbox). */
function Toggle({ name, checked, onChange, title, help }: { name: string; checked: boolean; onChange: (v: boolean) => void; title: string; help: string }) {
  return (
    <label className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3 ${checked ? "border-brand bg-brand/5" : "border-line bg-white"}`}>
      <input type="checkbox" name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-brand" />
      <span>
        <span className="block text-sm font-semibold text-ink">{title}</span>
        <span className="block text-xs text-muted">{help}</span>
      </span>
    </label>
  );
}

export default function NewAccountPage() {
  const [state, action, pending] = useActionState(createCustomerAction, null);
  const [portal, setPortal] = useState(true);
  const [welcome, setWelcome] = useState(false);
  return (
    <div className="max-w-2xl">
      <PageHeader title="Nuevo cliente" subtitle="Para registrar un cliente que ya tienes, sin pasar por cotización y firma" actions={<Link href="/clientes" className="text-sm font-semibold text-brand hover:underline">Volver</Link>} />
      <form action={action} onSubmit={(e) => submitKeepingFields(e, action)} className="space-y-5 rounded-xl border border-line bg-white p-5" data-testid="new-account-form">
        <section className="space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wide text-muted">Empresa</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nombre de la empresa" htmlFor="company" required><Input id="company" name="company" required autoComplete="organization" /></Field>
            <Field label="Representante legal" htmlFor="legalRepresentative"><Input id="legalRepresentative" name="legalRepresentative" /></Field>
            <Field label="RUC o cédula" htmlFor="ruc" required><Input id="ruc" name="ruc" required inputMode="text" /></Field>
            <Field label="DV" htmlFor="dv" required><Input id="dv" name="dv" required inputMode="numeric" maxLength={4} /></Field>
            <Field label="WhatsApp de la empresa" htmlFor="whatsapp" required><Input id="whatsapp" name="whatsapp" type="tel" required placeholder="6000-0000" /></Field>
            <Field label="Correo de facturación" htmlFor="billingEmail" required><Input id="billingEmail" name="billingEmail" type="email" required /></Field>
          </div>
        </section>
        <section className="space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wide text-muted">Contacto principal</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nombre" htmlFor="contactName" required><Input id="contactName" name="contactName" required autoComplete="name" /></Field>
            <Field label="Cargo" htmlFor="contactRole"><Input id="contactRole" name="contactRole" placeholder="Gerente, administración…" /></Field>
            <Field label="WhatsApp / teléfono" htmlFor="contactPhone"><Input id="contactPhone" name="contactPhone" type="tel" /></Field>
            <Field label="Correo" htmlFor="contactEmail" required={portal}><Input id="contactEmail" name="contactEmail" type="email" required={portal} /></Field>
          </div>
        </section>
        <section className="space-y-3">
          <Toggle name="portalAccess" checked={portal} onChange={setPortal} title="Darle acceso al portal" help="Se le crea su usuario y le llega la clave temporal por correo (y por WhatsApp si pusiste el teléfono)." />
          <Toggle name="welcome" checked={welcome} onChange={setWelcome} title="Enviar mensaje de bienvenida" help="Para clientes nuevos. Si ya es cliente desde antes, déjalo apagado." />
        </section>
        <p className="text-xs text-muted">Los contratos se agregan después desde una cotización: al firmarla, queda en este mismo cliente (se reconoce por el RUC).</p>
        {state && !state.ok ? <p className="text-sm text-red-600" role="alert">{state.message}</p> : null}
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">{pending ? "Guardando…" : "Crear cliente"}</Button>
      </form>
    </div>
  );
}
