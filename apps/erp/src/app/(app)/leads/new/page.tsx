"use client";

import { Button, Field, Input, Select, Textarea } from "@vijor/ui";
import Link from "next/link";
import { type KeyboardEvent, useActionState, useEffect, useRef, useState } from "react";

import { submitKeepingFields } from "@/components/action-form";
import { PageHeader } from "@/components/ui";
import { createLeadAction } from "@/lib/actions";
import type { ContactMatch } from "@/lib/contact-search";

type Fields = { name: string; company: string; phone: string; email: string; need: string; users: string };
const EMPTY: Fields = { name: "", company: "", phone: "", email: "", need: "soporte", users: "" };
const NEEDS = new Set(["internet", "soporte", "combo", "otros"]);
const STAGE: Record<string, string> = { nuevo: "Lead nuevo", visita: "Lead con visita", cotizado: "Lead cotizado", contrato: "Lead en contrato", ganado: "Lead ganado", perdido: "Lead perdido" };
const ACCOUNT: Record<string, string> = { activo: "Cliente activo", suspendido: "Cliente suspendido", cancelado: "Cliente cancelado" };

/** Suggestions while typing: waits 250 ms after the last key, cancels the previous search. */
function useContactSearch(q: string, enabled: boolean): { items: ContactMatch[]; loading: boolean } {
  const [items, setItems] = useState<ContactMatch[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!enabled || q.trim().length < 2) {
      setItems([]);
      setLoading(false);
      return;
    }
    const ctl = new AbortController();
    setLoading(true);
    const t = setTimeout(() => {
      fetch(`/api/buscar-contacto?q=${encodeURIComponent(q.trim())}`, { signal: ctl.signal, cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<ContactMatch[]>) : []))
        .then((r) => setItems(Array.isArray(r) ? r : []))
        .catch(() => {})
        .finally(() => {
          if (!ctl.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, enabled]);
  return { items, loading };
}

/** An input that offers the existing customers and leads as the person types (big rows, phone first). */
function SearchInput({ id, name, value, onChange, onPick, required, placeholder }: { id: string; name: string; value: string; onChange: (v: string) => void; onPick: (m: ContactMatch) => void; required?: boolean; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useRef(false);
  const { items, loading } = useContactSearch(value, open && typed.current);
  const show = open && typed.current && value.trim().length >= 2 && (items.length > 0 || loading);

  const pick = (m: ContactMatch) => {
    onPick(m);
    typed.current = false;
    setOpen(false);
    setActive(-1);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!show) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && active >= 0 && items[active]) { e.preventDefault(); pick(items[active]); }
    else if (e.key === "Escape") setOpen(false);
  };

  return (
    <div className="relative">
      <Input
        id={id}
        name={name}
        value={value}
        required={required}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={show}
        aria-controls={`${id}-sugerencias`}
        aria-autocomplete="list"
        onChange={(e) => { typed.current = true; setOpen(true); setActive(-1); onChange(e.target.value); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKey}
      />
      {show ? (
        <ul id={`${id}-sugerencias`} role="listbox" className="absolute inset-x-0 top-full z-30 mt-1 max-h-80 overflow-auto rounded-xl border border-line bg-white shadow-lg" data-testid={`${id}-suggestions`}>
          {items.length === 0 ? <li className="px-4 py-3 text-sm text-muted">Buscando…</li> : null}
          {items.map((m, i) => (
            <li key={`${m.kind}-${m.id}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={`flex min-h-12 w-full flex-col items-start gap-0.5 border-b border-line px-4 py-2 text-left last:border-b-0 hover:bg-brand/5 ${i === active ? "bg-brand/10" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(m)}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{m.company || m.name}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${m.kind === "cliente" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>
                    {m.kind === "cliente" ? (ACCOUNT[m.status] ?? "Cliente") : (STAGE[m.status] ?? "Lead")}
                  </span>
                </span>
                <span className="text-xs text-muted">{[m.company ? m.name : "", m.phone, m.email].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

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
