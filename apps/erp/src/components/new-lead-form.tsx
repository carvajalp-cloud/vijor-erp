"use client";

import { Button, Field, Input, Select, Textarea } from "@vijor/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useRef, useState } from "react";

import { submitKeepingFields } from "@/components/action-form";
import { ContactSearchInput as SearchInput } from "@/components/contact-search-input";
import { QuoteForm } from "@/components/quote-form";
import { createLeadAction, leadForQuoteAction } from "@/lib/actions";
import type { ContactMatch } from "@/lib/contact-search";
import { NEED_LABEL, PROSPECT_SOURCE } from "@/lib/format";
import type { Preset } from "@/lib/quote-items";

type Fields = { name: string; company: string; phone: string; email: string; need: string; users: string };
const EMPTY: Fields = { name: "", company: "", phone: "", email: "", need: "combo", users: "" };
const NEEDS = new Set(["internet", "soporte", "combo", "otros"]);

/**
 * «Nuevo lead»: search or type the person; a company nobody has becomes a customer. The main path is the 2027 offer
 * (owner 2026-12-08): «Crear lead y armar la propuesta» saves the lead once and opens its services proposal. The old
 * plans are no longer offered; «Cotizar otros productos» keeps the quick quote of «Mis productos» on the same page.
 */
export function NewLeadForm({ presets }: { presets: Preset[] }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(createLeadAction, null);
  const [f, setF] = useState<Fields>(EMPTY);
  const [picked, setPicked] = useState<ContactMatch | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [opening, setOpening] = useState(false);
  const [proposalError, setProposalError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const savedLead = useRef<string | null>(null);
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

  // the proposal and the quote need their lead: saved once (a refused one can be retried without a second lead)
  const getLeadId = async (): Promise<{ ok: true; leadId: string } | { ok: false; message: string }> => {
    if (savedLead.current) return { ok: true, leadId: savedLead.current };
    if (!formRef.current) return { ok: false, message: "Recarga la página e intenta de nuevo." };
    const r = await leadForQuoteAction(new FormData(formRef.current));
    if (r.ok) savedLead.current = r.leadId;
    return r;
  };

  const openProposal = async () => {
    setProposalError(null);
    if (formRef.current && !formRef.current.reportValidity()) return;
    setOpening(true);
    const r = await getLeadId();
    if (!r.ok) {
      setOpening(false);
      setProposalError(r.message);
      return;
    }
    router.push(`/leads/${r.leadId}/servicios`);
  };

  const users = Number(f.users);
  return (
    <div className="space-y-4">
      {/* a refused lead keeps what was typed; a created one redirects to its page */}
      <form ref={formRef} action={action} onSubmit={(e) => submitKeepingFields(e, action)} className="space-y-4 rounded-xl border border-line bg-white p-5" data-testid="new-lead-form">
        <p className="text-xs text-muted">Busca por nombre, empresa o teléfono. Empresa nueva = cliente nuevo.</p>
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
        <input type="hidden" name="pickedKind" value={picked?.kind ?? ""} />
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
          <Field label="Le interesa" htmlFor="need">
            <Select id="need" name="need" value={f.need} onChange={(e) => set("need")((e.target as HTMLInputElement | HTMLSelectElement).value)}>
              {Object.entries(NEED_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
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
        {/* Phase 8: a prospect found by the team (any field below marks it as cold: never enrolled in automatic follow-up, no automatic customer) */}
        <details className="rounded-lg border border-dashed border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold">Es un prospecto que buscamos nosotros (ficha)</summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <Field label="Cargo" htmlFor="contactRole"><Input id="contactRole" name="contactRole" /></Field>
            <Field label="LinkedIn" htmlFor="linkedinUrl"><Input id="linkedinUrl" name="linkedinUrl" placeholder="linkedin.com/in/…" /></Field>
            <Field label="Rubro" htmlFor="sector"><Input id="sector" name="sector" /></Field>
            <Field label="Empleados" htmlFor="employees"><Input id="employees" name="employees" type="number" min={0} /></Field>
            <Field label="Sedes" htmlFor="sites"><Input id="sites" name="sites" type="number" min={0} /></Field>
            <Field label="Prioridad" htmlFor="priority">
              <Select id="priority" name="priority" defaultValue="">
                <option value="">—</option><option value="1">1 · Alta</option><option value="2">2 · Media</option><option value="3">3 · Baja</option>
              </Select>
            </Field>
            <Field label="Fuente" htmlFor="prospectSource">
              <Select id="prospectSource" name="prospectSource" buttons="never" defaultValue="">
                <option value="">—</option>
                {Object.entries(PROSPECT_SOURCE).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </Field>
            <Field label="Señal (qué está pasando)" htmlFor="signal"><Input id="signal" name="signal" placeholder="Abrió sucursal, contrata personal…" /></Field>
          </div>
        </details>
        {state && !state.ok ? <p className="text-sm text-red-600">{state.message}</p> : null}
        {proposalError ? <p className="text-sm text-red-600" role="alert">{proposalError}</p> : null}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button type="button" className="min-h-12" onClick={() => void openProposal()} disabled={opening || pending} data-testid="lead-services-proposal">
            {opening ? "Abriendo…" : "Crear lead y armar la propuesta"}
          </Button>
          {quoting ? null : <Button type="submit" variant="secondary" className="min-h-12" disabled={pending || opening}>{pending ? "Guardando…" : "Crear lead sin propuesta"}</Button>}
          <Button type="button" className="min-h-12" variant="secondary" onClick={() => setQuoting((q) => !q)} data-testid="lead-quote-toggle">
            {quoting ? "Cerrar la cotización" : "Cotizar otros productos"}
          </Button>
        </div>
      </form>

      {quoting ? (
        <section className="space-y-2 rounded-xl border border-brand/30 bg-white p-5" data-testid="lead-quote">
          <h2 className="text-lg font-bold">Otros productos</h2>
          <p className="text-xs text-muted">Equipos y trabajos aparte. Los servicios 2027 van en la propuesta.</p>
          <QuoteForm getLeadId={getLeadId} plans={[]} promo={null} combo={null} addons={[]} defaultUsers={users > 0 ? users : undefined} presets={presets} openAfterCreate />
        </section>
      ) : null}
    </div>
  );
}
