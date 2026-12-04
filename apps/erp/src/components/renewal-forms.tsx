"use client";

import { Field, Input, Select, Textarea } from "@vijor/ui";
import { useState } from "react";

import { ActionForm } from "@/components/action-form";
import { createRenewalAction, renewalAction } from "@/lib/actions";
import { RENEWAL_KIND } from "@/lib/format";

export function NewRenewalForm({ accounts, accountId }: { accounts: { id: string; company: string }[]; accountId?: string | undefined }) {
  return (
    <ActionForm action={createRenewalAction} submitLabel="Guardar vencimiento" className="mt-3 space-y-3">
      <Field label="Cliente" htmlFor="accountId" required>
        <Select id="accountId" name="accountId" buttons="never" defaultValue={accountId ?? ""} required>
          <option value="">Elige el cliente…</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.company}</option>
          ))}
        </Select>
      </Field>
      <Field label="Tipo" htmlFor="kind">
        <Select id="kind" name="kind" defaultValue="licencia_microsoft">
          {Object.entries(RENEWAL_KIND).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Descripción" htmlFor="description" required><Input id="description" name="description" required placeholder="Ej.: Microsoft 365 Business Standard" /></Field>
        <Field label="Vence el" htmlFor="expiresOn" required><Input id="expiresOn" name="expiresOn" type="date" required /></Field>
        <Field label="Proveedor" htmlFor="vendor"><Input id="vendor" name="vendor" placeholder="Intcomex, Fortinet…" /></Field>
        <Field label="Serie / contrato" htmlFor="reference"><Input id="reference" name="reference" /></Field>
        <Field label="Cantidad" htmlFor="quantity"><Input id="quantity" name="quantity" type="number" min={1} /></Field>
        <Field label="Avisar con (días)" htmlFor="noticeDays"><Input id="noticeDays" name="noticeDays" type="number" min={1} max={365} defaultValue={60} /></Field>
        <Field label="Costo (US$)" htmlFor="costAmount"><Input id="costAmount" name="costAmount" inputMode="decimal" /></Field>
        <Field label="Precio al cliente (US$)" htmlFor="priceAmount"><Input id="priceAmount" name="priceAmount" inputMode="decimal" /></Field>
      </div>
      <Field label="Notas" htmlFor="notes"><Textarea id="notes" name="notes" className="min-h-16" /></Field>
    </ActionForm>
  );
}

/** Row actions: register the call, renew (opens the next term), or close without renewing. */
export function RenewalRowActions({ id, suggestedNext }: { id: string; suggestedNext: string }) {
  const [mode, setMode] = useState<"none" | "renew" | "close">("none");
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <ActionForm action={renewalAction} submitLabel="Ya lo llamé" variant="ghost">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="op" value="contacted" />
        </ActionForm>
        <button type="button" className="pill border border-line bg-white" onClick={() => setMode(mode === "renew" ? "none" : "renew")}>Renovar</button>
        <button type="button" className="pill border border-line bg-white" onClick={() => setMode(mode === "close" ? "none" : "close")}>No se renueva</button>
      </div>
      {mode === "renew" ? (
        <ActionForm action={renewalAction} submitLabel="Renovar" className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-3">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="op" value="renew" />
          <Field label="Nuevo vencimiento" htmlFor={`e-${id}`}><Input id={`e-${id}`} name="expiresOn" type="date" defaultValue={suggestedNext} required /></Field>
          <Field label="Precio (US$)" htmlFor={`p-${id}`}><Input id={`p-${id}`} name="priceAmount" inputMode="decimal" /></Field>
          <Field label="Nota" htmlFor={`n-${id}`}><Input id={`n-${id}`} name="note" /></Field>
        </ActionForm>
      ) : null}
      {mode === "close" ? (
        <ActionForm action={renewalAction} submitLabel="Cerrar" className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="op" value="close" />
          <Field label="Cómo" htmlFor={`s-${id}`}>
            <Select id={`s-${id}`} name="status" defaultValue="no_renovar">
              <option value="no_renovar">No se renueva</option>
              <option value="cancelado">Cancelado</option>
            </Select>
          </Field>
          <Field label="Motivo" htmlFor={`m-${id}`}><Input id={`m-${id}`} name="note" required /></Field>
        </ActionForm>
      ) : null}
    </div>
  );
}
