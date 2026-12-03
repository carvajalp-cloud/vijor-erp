"use client";

import { Button, Field, Input } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ContactSearchInput } from "@/components/contact-search-input";
import { quoteLeadAction } from "@/lib/actions";
import type { ContactMatch } from "@/lib/contact-search";

/**
 * «Cotizar», step 1: who is it for. Type and tap an existing customer or lead, or fill a new one and continue.
 * `from` = the quote being duplicated (its lines come along to step 2).
 */
export function QuoteStart({ from, error: initialError }: { from?: string | undefined; error?: string | undefined }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const suffix = from ? `&from=${from}` : "";

  const go = (input: Parameters<typeof quoteLeadAction>[0]) =>
    start(async () => {
      setError(null);
      const r = await quoteLeadAction(input);
      if (r.ok) router.push(`/cotizaciones/nueva?lead=${r.leadId}${suffix}`);
      else setError(r.message);
    });
  const onPick = (m: ContactMatch) => go({ kind: m.kind, id: m.id });

  return (
    <div className="space-y-4 rounded-xl border border-line bg-white p-5" data-testid="quote-start">
      <Field label="¿Para quién es?" htmlFor="q-name" required hint="Escribe nombre, empresa o teléfono. Si ya existe, tócalo en la lista.">
        <ContactSearchInput id="q-name" name="name" value={name} onChange={setName} onPick={onPick} placeholder="Buscar cliente o lead" autoFocus />
      </Field>
      <details className="rounded-xl border border-line p-3" open={name.trim().length >= 2}>
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-ink">Es alguien nuevo</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-3">
          <Field label="Empresa" htmlFor="q-company"><Input id="q-company" value={company} onChange={(e) => setCompany(e.target.value)} /></Field>
          <Field label="WhatsApp / teléfono" htmlFor="q-phone"><Input id="q-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label="Correo" htmlFor="q-email"><Input id="q-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        </div>
        <Button className="mt-4 w-full sm:w-auto" disabled={pending || name.trim().length < 2} onClick={() => go({ kind: "nuevo", name, company, phone, email })} data-testid="quote-start-new">
          {pending ? "…" : "Seguir con la cotización"}
        </Button>
      </details>
      {pending ? <p className="text-sm text-muted">Preparando…</p> : null}
      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
    </div>
  );
}
