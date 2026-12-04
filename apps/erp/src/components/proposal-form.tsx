"use client";

import { Button, Field, Input, Textarea } from "@vijor/ui";
import { useEffect, useState, useTransition } from "react";

import { type ProposalDraft, type ProposalLineDraft, type ProposalTotals, previewProposalAction, saveProposalAction } from "@/lib/actions";
import { LINE_KIND, money } from "@/lib/format";

const emptyLine = (): ProposalLineDraft => ({ kind: "equipo", description: "", sku: "", qty: "1", unitCost: "", unitPrice: "", taxable: true });

/** Line editor with live totals from ventas (the only place that computes them). Costs and margin stay internal. */
export function ProposalForm({ leadId, proposalId, initial }: { leadId?: string | undefined; proposalId?: string | undefined; initial?: ProposalDraft | undefined }) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [lines, setLines] = useState<ProposalLineDraft[]>(initial?.lines.length ? initial.lines : [emptyLine()]);
  const [validDays, setValidDays] = useState(String(initial?.validDays ?? 15));
  const [paymentTerms, setPaymentTerms] = useState(initial?.paymentTerms ?? "50 % de anticipo al aceptar y 50 % contra entrega.");
  const [deliveryTerms, setDeliveryTerms] = useState(initial?.deliveryTerms ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [margin, setMargin] = useState("30");
  const [totals, setTotals] = useState<ProposalTotals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();

  useEffect(() => {
    const t = setTimeout(() => {
      if (!lines.some((l) => l.description.trim() && l.unitPrice.trim())) return setTotals(null);
      void previewProposalAction(lines).then((r) => {
        if (r.ok) {
          setTotals(r.totals);
          setError(null);
        } else setError(r.message);
      });
    }, 400);
    return () => clearTimeout(t);
  }, [lines]);

  const set = (i: number, patch: Partial<ProposalLineDraft>) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  /** price = cost / (1 − margin): the same formula as ventas' `priceForMargin`, only a helper for typing. */
  const applyMargin = (i: number) => {
    const cost = Number(lines[i]!.unitCost);
    const m = Number(margin);
    if (!(cost >= 0) || !(m >= 0 && m < 100)) return;
    set(i, { unitPrice: (cost / (1 - m / 100)).toFixed(2) });
  };

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        startSave(async () => {
          const r = await saveProposalAction({ leadId, proposalId }, { title, lines, validDays: Number(validDays) || undefined, paymentTerms, deliveryTerms, notes });
          if (r && !r.ok) setError(r.message);
        });
      }}
      data-testid="proposal-form"
    >
      <div className="rounded-xl border border-line bg-white p-5">
        <Field label="Título" htmlFor="title" required><Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej.: Red inalámbrica para la sede de Chorrera" required /></Field>
      </div>

      <div className="space-y-3 rounded-xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="font-bold">Líneas</h2>
          <label className="flex items-center gap-2 text-sm">
            Margen para calcular precio
            <Input value={margin} onChange={(e) => setMargin(e.target.value)} inputMode="decimal" className="w-20" aria-label="Margen %" /> %
          </label>
        </div>
        {lines.map((l, i) => (
          <div key={i} className="grid gap-2 rounded-lg border border-line p-3 md:grid-cols-12">
            <select className="rounded-lg border border-line px-2 py-2 md:col-span-2" value={l.kind} onChange={(e) => set(i, { kind: e.target.value })} aria-label="Tipo">
              {Object.entries(LINE_KIND).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <Input className="md:col-span-4" placeholder="Descripción" value={l.description} onChange={(e) => set(i, { description: e.target.value })} aria-label="Descripción" />
            <Input className="md:col-span-2" placeholder="N.º de parte" value={l.sku ?? ""} onChange={(e) => set(i, { sku: e.target.value })} aria-label="Número de parte" />
            <Input className="md:col-span-1" placeholder="Cant." inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label="Cantidad" />
            <Input className="md:col-span-1" placeholder="Costo" inputMode="decimal" value={l.unitCost} onChange={(e) => set(i, { unitCost: e.target.value })} aria-label="Costo unitario" />
            <Input className="md:col-span-2" placeholder="Precio" inputMode="decimal" value={l.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value })} aria-label="Precio unitario" />
            <div className="flex flex-wrap items-center gap-3 text-sm md:col-span-12">
              <label className="flex items-center gap-1"><input type="checkbox" checked={l.taxable} onChange={(e) => set(i, { taxable: e.target.checked })} /> Lleva ITBMS</label>
              <button type="button" className="text-brand hover:underline" onClick={() => applyMargin(i)}>Precio con {margin} % de margen</button>
              {lines.length > 1 ? <button type="button" className="text-red-600 hover:underline" onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))}>Quitar</button> : null}
            </div>
          </div>
        ))}
        <Button variant="ghost" size="sm" onClick={() => setLines((ls) => [...ls, emptyLine()])}>+ Agregar línea</Button>
        {totals ? (
          <dl className="ml-auto grid max-w-sm grid-cols-2 gap-1 text-sm" data-testid="proposal-totals">
            <dt>Subtotal</dt><dd className="text-right">{money(totals.subtotal)}</dd>
            <dt>ITBMS</dt><dd className="text-right">{money(totals.tax)}</dd>
            <dt className="font-bold">Total</dt><dd className="text-right font-bold">{money(totals.total)}</dd>
            <dt className="text-muted">Costo (interno)</dt><dd className="text-right text-muted">{money(totals.costTotal)}</dd>
            <dt className="text-muted">Margen (interno)</dt>
            <dd className={`text-right ${totals.lowMargin ? "font-semibold text-red-600" : "text-muted"}`}>{totals.marginPercent ?? "—"} %{totals.lowMargin ? " · bajo" : ""}</dd>
          </dl>
        ) : null}
      </div>

      <div className="grid gap-4 rounded-xl border border-line bg-white p-5 sm:grid-cols-2">
        <Field label="Válida por (días)" htmlFor="validDays"><Input id="validDays" type="number" min={1} max={90} value={validDays} onChange={(e) => setValidDays(e.target.value)} /></Field>
        <Field label="Forma de pago" htmlFor="paymentTerms"><Input id="paymentTerms" value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} /></Field>
        <Field label="Entrega e instalación" htmlFor="deliveryTerms"><Input id="deliveryTerms" value={deliveryTerms} onChange={(e) => setDeliveryTerms(e.target.value)} placeholder="Ej.: 10 días hábiles después del anticipo" /></Field>
        <Field label="Notas para el cliente" htmlFor="notes"><Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-16" /></Field>
      </div>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <Button type="submit" disabled={saving}>{saving ? "Guardando…" : "Guardar borrador"}</Button>
    </form>
  );
}
