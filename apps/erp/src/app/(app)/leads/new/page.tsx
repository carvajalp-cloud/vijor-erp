"use client";

import { Button, Field, Input, Select, Textarea } from "@vijor/ui";
import Link from "next/link";
import { useActionState, useState } from "react";

import { submitKeepingFields } from "@/components/action-form";
import { ContactSearchInput as SearchInput } from "@/components/contact-search-input";
import { PageHeader } from "@/components/ui";
import { createLeadAction } from "@/lib/actions";
import type { ContactMatch } from "@/lib/contact-search";

type Fields = { name: string; company: string; phone: string; email: string; need: string; users: string };
const EMPTY: Fields = { name: "", company: "", phone: "", email: "", need: "soporte", users: "" };
const NEEDS = new Set(["internet", "soporte", "combo", "otros"]);

export default function NewLeadPage() {
  const [state, action, pending] = useActionState(createLeadAction, null);
  const [f, setF] = useState<Fields>(EMPTY);
  const [picked, setPicked] = useState<ContactMatch | null>(null);
  const set = (k: keyof Fields) => (v: string) => setF((p) => ({ ...p, [k]: v }));

  const onPick = (m: ContactMatch) => {
    setPicked(m);
    setF((p) => ({
      ...p,
      name: m.name || p.name,
      company: m.company || p.company,
      phone: m.phone || p.phone,
      email: m.email || p.email,
      need: m.need && NEEDS.has(m.need) ? m.need : p.need,
      users: m.users ? String(m.users) : p.users,
    }));
  };

  return (
    <div className="max-w-2xl">
      <PageHeader title="Nuevo lead" subtitle="Llegó por teléfono, correo o en persona" />
      {/* a refused lead keeps what was typed; a created one redirects to its page */}
      <form action={action} onSubmit={(e) => submitKeepingFields(e, action)} className="space-y-4 rounded-xl border border-line bg-white p-5" data-testid="new-lead-form">
        <p className="text-sm text-muted">Escribe el nombre, la empresa o el teléfono: si ya es cliente o lead, tócalo en la lista y se llenan los datos.</p>
        {picked ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand/30 bg-brand/5 px-3 py-2 text-sm" data-testid="picked-contact">
            <span>
              Datos tomados de {picked.kind === "cliente" ? "el cliente" : "el lead"} <strong>{picked.company || picked.name}</strong>.
            </span>
            <span className="flex gap-3">
              <Link href={picked.kind === "cliente" ? `/clientes/${picked.id}` : `/leads/${picked.id}`} className="font-semibold text-brand hover:underline">
                {picked.kind === "cliente" ? "Ver cliente" : "Ver lead"}
              </Link>
              <button type="button" className="font-semibold text-muted hover:underline" onClick={() => { setPicked(null); setF(EMPTY); }}>
                Limpiar
              </button>
            </span>
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre" htmlFor="name" required>
            <SearchInput id="name" name="name" required value={f.name} onChange={set("name")} onPick={onPick} placeholder="Buscar o escribir nombre" />
          </Field>
          <Field label="Empresa" htmlFor="company">
            <SearchInput id="company" name="company" value={f.company} onChange={set("company")} onPick={onPick} placeholder="Buscar o escribir empresa" />
          </Field>
          <Field label="WhatsApp / teléfono" htmlFor="phone">
            <SearchInput id="phone" name="phone" value={f.phone} onChange={set("phone")} onPick={onPick} />
          </Field>
          <Field label="Correo" htmlFor="email"><Input id="email" name="email" type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} /></Field>
          <Field label="Necesidad" htmlFor="need">
            <Select id="need" name="need" value={f.need} onChange={(e) => set("need")((e.target as HTMLInputElement | HTMLSelectElement).value)}>
              <option value="internet">Internet</option><option value="soporte">Soporte TI</option><option value="combo">Internet y soporte</option><option value="otros">Otro</option>
            </Select>
          </Field>
          <Field label="Origen" htmlFor="source">
            <Select id="source" name="source" defaultValue="manual">
              <option value="manual">Manual</option><option value="whatsapp">WhatsApp</option><option value="email">Correo</option>
            </Select>
          </Field>
          <Field label="Usuarios (aprox.)" htmlFor="users"><Input id="users" name="users" type="number" min={1} value={f.users} onChange={(e) => set("users")(e.target.value)} /></Field>
        </div>
        <Field label="Notas" htmlFor="message"><Textarea id="message" name="message" /></Field>
        {state && !state.ok ? <p className="text-sm text-red-600">{state.message}</p> : null}
        <Button type="submit" disabled={pending}>{pending ? "Guardando…" : "Crear lead"}</Button>
      </form>
    </div>
  );
}
