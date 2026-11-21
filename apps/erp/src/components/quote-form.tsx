"use client";

import { Button, Checkbox, Field, Input, Select } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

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
/** A2: catalogo's resold-link add-on (no list price: the salesperson enters it per site). */
const LINK_ADDON = "enlace_reventa";

type LinkMode = "propio" | "reventa";
interface SiteDraft {
  key: number;
  name: string;
  mode: LinkMode;
  price: string;
  speed: string;
  carrier: string;
}

const PRICE_RE = /^\d{1,6}(\.\d{1,2})?$/;

/** What a resold-link site still lacks, in the salesperson's words; [] = complete. */
function missingOf(s: SiteDraft): string[] {
  if (s.mode !== "reventa") return [];
  const out: string[] = [];
  if (!PRICE_RE.test(s.price.trim()) || Number(s.price) <= 0) out.push("precio mensual");
  if (!/^\d{1,6}$/.test(s.speed.trim()) || Number(s.speed) <= 0) out.push("velocidad");
  if (s.carrier.trim().length < 2) out.push("operador");
  return out;
}

/**
 * The quoter: pick plan, users and Conecta sites; per site, the link is the customer's own (managed by Vijor) or one Vijor
 * resells under concession No. 500, with its monthly price, speed and carrier. Totals come from ventas (never computed here).
 * Phone first: big buttons for every choice, no drop-down lists, fields 48 px tall.
 */
export function QuoteForm({ leadId, plans, promo, combo, addons, defaultUsers, defaultPlan }: Props) {
  const extraUser = addons.find((a) => a.code === EXTRA_USER_ADDON);
  const linkName = addons.find((a) => a.code === LINK_ADDON)?.name ?? "Enlace de internet (reventa)";
  const router = useRouter();
  const support = plans.filter((p) => p.type === "soporte");
  const hasInternet = plans.some((p) => p.type === "internet");
  const [plan, setPlan] = useState(defaultPlan && support.some((p) => p.code === defaultPlan) ? defaultPlan : (support.find((p) => p.code === "negocio")?.code ?? support[0]?.code ?? ""));
  const [users, setUsers] = useState(defaultUsers ?? support.find((p) => p.code === plan)?.maxUsers ?? 10);
  const [sites, setSites] = useState<SiteDraft[]>([]);
  const nextKey = useRef(1);
  const [installation, setInstallation] = useState(true);
  const [totals, setTotals] = useState<QuoteTotals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const named = sites.map((s) => ({ ...s, name: s.name.trim() })).filter((s) => s.name.length > 0);
  const incomplete = named.some((s) => missingOf(s).length > 0);
  const draft: QuoteDraft = {
    supportPlanCode: plan || undefined,
    users: plan ? users : undefined,
    internetSites: named.map((s) => s.name),
    internetLinks: named
      .filter((s) => s.mode === "reventa" && missingOf(s).length === 0)
      .map((s) => ({ site: s.name, monthlyPrice: s.price.trim(), speedMbps: Number(s.speed), carrier: s.carrier.trim() })),
    includeInstallation: installation,
  };
  const draftKey = JSON.stringify(draft);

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
  }, [draftKey]);

  function submit(send: boolean) {
    start(async () => {
      const r = await createAndSendQuoteAction(leadId, draft, send);
      if (r.ok) router.refresh();
      else setError(r.message);
    });
  }

  const update = (key: number, patch: Partial<SiteDraft>) => setSites((list) => list.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const addSite = () => {
    const key = nextKey.current++;
    setSites((list) => [...list, { key, name: list.length === 0 ? "Sede principal" : "", mode: "propio", price: "", speed: "", carrier: "" }]);
  };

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
            <Input id="users" type="number" inputMode="numeric" min={1} max={500} value={users} onChange={(e) => setUsers(Number(e.target.value))} />
          </Field>
        ) : null}
        {hasInternet ? (
          <section className="space-y-3" data-testid="conecta-sites" aria-labelledby="conecta-sites-title">
            <div>
              <h3 id="conecta-sites-title" className="text-sm font-medium text-ink">Conecta: internet gestionado por sede</h3>
              {combo?.active ? <p className="text-sm text-muted">Con Conecta, el plan de soporte lleva {combo.percent} % de descuento (el enlace no).</p> : null}
            </div>
            {sites.map((s, i) => {
              const missing = s.name.trim() ? missingOf(s) : [];
              return (
                <div key={s.key} className="space-y-3 rounded-xl border border-line p-3" data-testid={`conecta-site-${i}`}>
                  <Field label={`Sede ${i + 1}`} htmlFor={`site-${s.key}-name`}>
                    <Input id={`site-${s.key}-name`} value={s.name} maxLength={120} placeholder="Sede principal" onChange={(e) => update(s.key, { name: e.target.value })} />
                  </Field>
                  <Field label="Enlace de internet" htmlFor={`site-${s.key}-mode`}>
                    <Select id={`site-${s.key}-mode`} name={`site-${s.key}-mode`} buttons="always" value={s.mode} onChange={(e) => update(s.key, { mode: e.target.value as LinkMode })}>
                      <option value="propio">Propio del cliente</option>
                      <option value="reventa">Lo provee Vijor (reventa)</option>
                    </Select>
                  </Field>
                  {s.mode === "reventa" ? (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="Precio mensual (sin ITBMS)" htmlFor={`site-${s.key}-price`}>
                        <Input id={`site-${s.key}-price`} inputMode="decimal" placeholder="65.00" value={s.price} onChange={(e) => update(s.key, { price: e.target.value.replace(",", ".") })} />
                      </Field>
                      <Field label="Velocidad (Mbps)" htmlFor={`site-${s.key}-speed`}>
                        <Input id={`site-${s.key}-speed`} type="number" inputMode="numeric" min={1} placeholder="200" value={s.speed} onChange={(e) => update(s.key, { speed: e.target.value })} />
                      </Field>
                      <Field label="Operador" htmlFor={`site-${s.key}-carrier`}>
                        <Input id={`site-${s.key}-carrier`} maxLength={80} value={s.carrier} onChange={(e) => update(s.key, { carrier: e.target.value })} />
                      </Field>
                    </div>
                  ) : null}
                  {missing.length > 0 ? <p className="text-sm text-amber-700" role="status">Falta: {missing.join(", ")}.</p> : null}
                  <Button variant="ghost" onClick={() => setSites((list) => list.filter((x) => x.key !== s.key))}>Quitar sede</Button>
                </div>
              );
            })}
            <Button variant="secondary" className="w-full" onClick={addSite} data-testid="add-conecta-site">Agregar sede con Conecta</Button>
          </section>
        ) : null}
        {plan ? (
          <label className="flex min-h-12 items-center gap-2 text-sm">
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
            {draft.internetLinks && draft.internetLinks.length > 0 ? <p className="mt-2 text-xs text-muted">{linkName}: precio por sede que escribiste, sin descuento combo.</p> : null}
          </>
        ) : (
          <p className="text-muted">Elige un plan o agrega sedes de Conecta para ver el total.</p>
        )}
        {incomplete ? <p className="mt-3 text-amber-700">Completa los datos del enlace de reventa antes de crear la cotización.</p> : null}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Button variant="secondary" disabled={pending || !totals || incomplete} onClick={() => submit(false)}>Guardar borrador</Button>
          <Button disabled={pending || !totals || incomplete} onClick={() => submit(true)} data-testid="send-quote">{pending ? "…" : "Crear y enviar"}</Button>
        </div>
      </div>
    </div>
  );
}
