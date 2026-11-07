"use client";

import { Button, Checkbox, Field, Input, Select } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { type QuoteDraft, type QuoteTotals, createAndSendQuoteAction, previewQuoteAction } from "@/lib/actions";
import { money } from "@/lib/format";

interface Props {
  leadId: string;
  plans: { code: string; name: string; type: string; price: string; maxUsers: number }[];
  promo: { available: boolean; fallbackPrice: string } | null;
  combo: { percent: string; active: boolean } | null;
  /** ventas' add-on read model (A1): the extra-user price shown in the hint comes from here, never hand-written. */
  addons: { code: string; name: string; price: string; billing?: "mensual" | "unico" | undefined }[];
  defaultUsers?: number | undefined;
  defaultPlan?: string | undefined;
}

/** catalogo's add-on charged per user above the plan (ventas `quote.ts` `extraUserAddon`). */
const EXTRA_USER_ADDON = "usuario_adicional";

/** The quoter: pick plan, users and Conecta sites; totals come from ventas (never computed here). */
export function QuoteForm({ leadId, plans, promo, combo, addons, defaultUsers, defaultPlan }: Props) {
  const extraUser = addons.find((a) => a.code === EXTRA_USER_ADDON);
  const router = useRouter();
  const support = plans.filter((p) => p.type === "soporte");
  const hasInternet = plans.some((p) => p.type === "internet");
  const [plan, setPlan] = useState(defaultPlan && support.some((p) => p.code === defaultPlan) ? defaultPlan : (support.find((p) => p.code === "negocio")?.code ?? support[0]?.code ?? ""));
  const [users, setUsers] = useState(defaultUsers ?? support.find((p) => p.code === plan)?.maxUsers ?? 10);
  const [sites, setSites] = useState<string>("");
  const [installation, setInstallation] = useState(true);
  const [totals, setTotals] = useState<QuoteTotals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const draft: QuoteDraft = {
    supportPlanCode: plan || undefined,
    users: plan ? users : undefined,
    internetSites: sites.split("\n").map((s) => s.trim()).filter(Boolean),
    includeInstallation: installation,
  };

  useEffect(() => {
    if (!draft.supportPlanCode && (draft.internetSites?.length ?? 0) === 0) {
      setTotals(null);
      return;
    }
    const t = setTimeout(() => {
      void previewQuoteAction(draft).then((r) => {
        if (r.ok) {
          setTotals(r.totals);
          setError(null);
        } else setError(r.message);
      });
    }, 300);
    return () => clearTimeout(t);
  }, [plan, users, sites, installation]);

  function submit(send: boolean) {
    start(async () => {
      const r = await createAndSendQuoteAction(leadId, draft, send);
      if (r.ok) router.refresh();
      else setError(r.message);
    });
  }

  return (
    <div className="mt-3 grid gap-5 md:grid-cols-2" data-testid="quote-form">
      <div className="space-y-4">
        <Field label="Plan de soporte" htmlFor="plan">
          <Select id="plan" value={plan} onChange={(e) => { setPlan(e.target.value); const p = support.find((x) => x.code === e.target.value); if (p) setUsers((u) => Math.max(u, 1) || p.maxUsers); }}>
            <option value="">Sin soporte (solo Conecta)</option>
            {support.map((p) => (
              <option key={p.code} value={p.code}>{p.name} · hasta {p.maxUsers} usuarios · {money(p.price)}/mes</option>
            ))}
          </Select>
        </Field>
        {plan ? (
          <Field label="Usuarios" htmlFor="users" hint={extraUser ? `Por encima del plan se cobra ${money(extraUser.price)} más ITBMS por usuario` : undefined}>
            <Input id="users" type="number" min={1} max={500} value={users} onChange={(e) => setUsers(Number(e.target.value))} />
          </Field>
        ) : null}
        {hasInternet ? (
          <Field label="Conecta — sedes (una por línea)" htmlFor="sites" hint={combo?.active ? `Con Conecta, el plan de soporte lleva ${combo.percent} % de descuento` : undefined}>
            <textarea id="sites" className="block w-full rounded-lg border border-line px-3 py-2 text-sm" rows={2} value={sites} onChange={(e) => setSites(e.target.value)} placeholder="Sede principal" />
          </Field>
        ) : null}
        {plan ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={installation} onChange={(e) => setInstallation(e.target.checked)} />
            Incluir instalación {promo ? (promo.available ? "(gratis: promoción vigente)" : `(${money(promo.fallbackPrice)})`) : ""}
          </label>
        ) : null}
      </div>
      <div className="rounded-xl bg-slate-50 p-4 text-sm">
        {error ? <p className="text-red-600">{error}</p> : null}
        {totals ? (
          <>
            <ul className="space-y-1">
              {totals.lines.map((l, i) => (
                <li key={i} className="flex justify-between gap-2"><span>{l.description}</span><span>{money(l.lineTotal)}</span></li>
              ))}
            </ul>
            <dl className="mt-3 space-y-1 border-t border-line pt-3">
              {Number(totals.discount) > 0 ? <div className="flex justify-between"><dt>Descuento combo</dt><dd>−{money(totals.discount)}</dd></div> : null}
              <div className="flex justify-between"><dt>ITBMS</dt><dd>{money(totals.itbms)}</dd></div>
              <div className="flex justify-between font-bold text-brand-dark"><dt>Mensualidad</dt><dd data-testid="quote-monthly">{money(totals.monthlyTotal)}</dd></div>
              <div className="flex justify-between"><dt>Primer pago</dt><dd>{money(totals.total)}</dd></div>
            </dl>
          </>
        ) : (
          <p className="text-muted">Elige un plan o agrega sedes de Conecta para ver el total.</p>
        )}
        <div className="mt-4 flex gap-2">
          <Button size="sm" variant="secondary" disabled={pending || !totals} onClick={() => submit(false)}>Guardar borrador</Button>
          <Button size="sm" disabled={pending || !totals} onClick={() => submit(true)} data-testid="send-quote">{pending ? "…" : "Crear y enviar"}</Button>
        </div>
      </div>
    </div>
  );
}
