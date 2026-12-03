"use client";

import { Button, Checkbox, Field, Input, Select } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { type QuoteDraft, type QuoteTotals, createAndSendQuoteAction, deletePresetAction, markPresetsUsedAction, previewQuoteAction, savePresetAction } from "@/lib/actions";
import { money } from "@/lib/format";
import { ITEM_DESCRIPTION_MAX, ITEM_KIND_LABEL, ITEM_KINDS, type ItemBilling, type ItemDraft, type ItemKind, MAX_ITEMS, type Preset, type QuoteInitial, initialItems, itemLines, itemMissing, newItem } from "@/lib/quote-items";

interface Props {
  leadId?: string | undefined;
  /** «Nuevo lead» with the quote on the same page: the lead is saved only when the quote is created. */
  getLeadId?: (() => Promise<{ ok: true; leadId: string } | { ok: false; message: string }>) | undefined;
  /** "Duplicar": what another quote asked (its `request`), to start from it. */
  initial?: QuoteInitial | undefined;
  /** "Mis productos" (ventas item presets), most used first. */
  presets?: Preset[] | undefined;
  /** The quick quote page opens the new quote; the lead page just refreshes its list. */
  openAfterCreate?: boolean | undefined;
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

/** "Duplicar": the Conecta sites of another quote, resold links with their price, speed and carrier. */
function initialSites(initial: QuoteInitial | undefined, key: () => number): SiteDraft[] {
  const links = initial?.internetLinks ?? [];
  return (initial?.internetSites ?? []).map((name) => {
    const l = links.find((x) => x.site === name);
    return l
      ? { key: key(), name, mode: "reventa", price: l.monthlyPrice, speed: String(l.speedMbps), carrier: l.carrier }
      : { key: key(), name, mode: "propio", price: "", speed: "", carrier: "" };
  });
}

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
 * The quoter: pick plan, users, Conecta sites and (A3) other products and services; per site, the link is the customer's own (managed by Vijor) or one Vijor
 * resells under concession No. 500, with its monthly price, speed and carrier. Totals come from ventas (never computed here).
 * Phone first: big buttons for every choice, no drop-down lists, fields 48 px tall.
 */
export function QuoteForm({ leadId, getLeadId, plans, promo, combo, addons, defaultUsers, defaultPlan, initial, presets: presetsIn = [], openAfterCreate = false }: Props) {
  const extraUser = addons.find((a) => a.code === EXTRA_USER_ADDON);
  const linkName = addons.find((a) => a.code === LINK_ADDON)?.name ?? "Enlace de internet (reventa)";
  const router = useRouter();
  const support = plans.filter((p) => p.type === "soporte");
  const hasInternet = plans.some((p) => p.type === "internet");
  const [plan, setPlan] = useState(() => {
    if (initial) return initial.supportPlanCode && support.some((p) => p.code === initial.supportPlanCode) ? initial.supportPlanCode : "";
    return defaultPlan && support.some((p) => p.code === defaultPlan) ? defaultPlan : (support.find((p) => p.code === "negocio")?.code ?? support[0]?.code ?? "");
  });
  const [users, setUsers] = useState(initial?.users ?? defaultUsers ?? support.find((p) => p.code === plan)?.maxUsers ?? 10);
  const nextKey = useRef(1);
  const [sites, setSites] = useState<SiteDraft[]>(() => initialSites(initial, () => nextKey.current++));
  const [items, setItems] = useState<ItemDraft[]>(() => initialItems(initial, () => nextKey.current++));
  const [installation, setInstallation] = useState(initial?.includeInstallation ?? true);
  const [presets, setPresets] = useState<Preset[]>(presetsIn);
  const [presetFilter, setPresetFilter] = useState("");
  const [usedPresets, setUsedPresets] = useState<string[]>([]);
  const [presetMsg, setPresetMsg] = useState<string | null>(null);
  const [totals, setTotals] = useState<QuoteTotals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const named = sites.map((s) => ({ ...s, name: s.name.trim() })).filter((s) => s.name.length > 0);
  const incomplete = named.some((s) => missingOf(s).length > 0) || items.some((i) => itemMissing(i).length > 0);
  const lines = itemLines(items);
  const draft: QuoteDraft = {
    supportPlanCode: plan || undefined,
    users: plan ? users : undefined,
    internetSites: named.map((s) => s.name),
    internetLinks: named
      .filter((s) => s.mode === "reventa" && missingOf(s).length === 0)
      .map((s) => ({ site: s.name, monthlyPrice: s.price.trim(), speedMbps: Number(s.speed), carrier: s.carrier.trim() })),
    ...(lines.length > 0 ? { items: lines } : {}),
    includeInstallation: installation,
  };
  const draftKey = JSON.stringify(draft);

  useEffect(() => {
    if (!draft.supportPlanCode && (draft.internetSites?.length ?? 0) === 0 && (draft.items?.length ?? 0) === 0) {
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
      for (const it of items) autoSave(it);
      let id = leadId;
      if (!id && getLeadId) {
        const l = await getLeadId();
        if (!l.ok) {
          setError(l.message);
          return;
        }
        id = l.leadId;
      }
      if (!id) return;
      const r = await createAndSendQuoteAction(id, draft, send);
      if (!r.ok) {
        setError(r.message);
        return;
      }
      if (usedPresets.length > 0) void markPresetsUsedAction(usedPresets);
      if (openAfterCreate && r.quoteId) router.push(`/cotizaciones/${r.quoteId}`);
      else router.refresh();
    });
  }

  const addPreset = (p: Preset) => {
    if (items.length >= MAX_ITEMS) return;
    setItems((list) => [...list, { key: nextKey.current++, kind: p.kind, description: p.description, qty: "1", price: p.unitPrice, billing: p.billing }]);
    setUsedPresets((u) => (u.includes(p.id) ? u : [...u, p.id]));
  };
  const savePreset = (it: ItemDraft) => {
    setPresetMsg(null);
    void savePresetAction({ kind: it.kind, description: it.description.trim(), unitPrice: it.price.trim(), billing: it.billing }).then((r) => {
      if (!r.ok) return setPresetMsg(r.message);
      setPresets((list) => [r.preset, ...list.filter((p) => p.id !== r.preset.id)]);
      setPresetMsg(`«${r.preset.description}» quedó en Mis productos.`);
    });
  };
  // a complete line whose product is not in «Mis productos» yet is saved there as soon as it is left
  const fold = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const autoSave = (it: ItemDraft) => {
    if (itemMissing(it).length === 0 && !presets.some((p) => fold(p.description) === fold(it.description))) savePreset(it);
  };
  const removePreset = (p: Preset) => {
    void deletePresetAction(p.id).then((r) => {
      if (r.ok) setPresets((list) => list.filter((x) => x.id !== p.id));
      else setPresetMsg(r.message);
    });
  };
  const shownPresets = presetFilter.trim() ? presets.filter((p) => p.description.toLowerCase().includes(presetFilter.trim().toLowerCase())) : presets;

  const update = (key: number, patch: Partial<SiteDraft>) => setSites((list) => list.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const updateItem = (key: number, patch: Partial<ItemDraft>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const addItem = (kind: ItemKind) => setItems((list) => (list.length >= MAX_ITEMS ? list : [...list, newItem(nextKey.current++, kind)]));
  const addSite = () => {
    const key = nextKey.current++;
    setSites((list) => [...list, { key, name: list.length === 0 ? "Sede principal" : "", mode: "propio", price: "", speed: "", carrier: "" }]);
  };

  return (
    <div className="mt-3 grid gap-5 md:grid-cols-2" data-testid="quote-form">
      <div className="space-y-4">
        <Field label="Plan de soporte" htmlFor="plan">
          {/* A3: a button group, never a drop-down list (phone first) */}
          <Select id="plan" name="plan" buttons="always" value={plan} onChange={(e) => { setPlan(e.target.value); const p = support.find((x) => x.code === e.target.value); if (p) setUsers((u) => Math.max(u, 1) || p.maxUsers); }}>
            <option value="">Sin soporte</option>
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
        <section className="space-y-3" data-testid="quote-items" aria-labelledby="quote-items-title">
          <div>
            <h3 id="quote-items-title" className="text-sm font-medium text-ink">Otros productos y servicios</h3>
            <p className="text-sm text-muted">Escribe el precio unitario sin ITBMS. No lleva descuento combo ni garantía del primer mes.</p>
          </div>
          <div className="space-y-2 rounded-xl border border-brand/30 bg-brand/5 p-3" data-testid="presets">
            <p className="text-sm font-semibold text-ink">Mis productos</p>
            {presets.length === 0 ? (
              <p className="text-xs text-muted">Todavía no tienes productos guardados. Agrega una línea abajo y toca «Guardar en Mis productos»: la próxima vez sale aquí con su precio.</p>
            ) : (
              <>
                {presets.length > 8 ? <Input aria-label="Buscar en Mis productos" placeholder="Buscar producto…" value={presetFilter} onChange={(e) => setPresetFilter(e.target.value)} /> : null}
                <div className="flex max-h-56 flex-wrap gap-2 overflow-auto">
                  {shownPresets.map((p) => (
                    <span key={p.id} className="inline-flex items-stretch overflow-hidden rounded-full border border-line bg-white">
                      <button type="button" className="min-h-11 px-3 text-left text-sm hover:bg-brand/10" onClick={() => addPreset(p)} data-testid="preset-add">
                        + {p.description} <span className="text-muted">· {money(p.unitPrice)}{p.billing === "mensual" ? "/mes" : ""}</span>
                      </button>
                      <button type="button" aria-label={`Quitar ${p.description} de Mis productos`} className="min-h-11 border-l border-line px-3 text-muted hover:bg-red-50 hover:text-red-700" onClick={() => removePreset(p)}>×</button>
                    </span>
                  ))}
                </div>
              </>
            )}
            {presetMsg ? <p className="text-xs text-brand-dark" role="status">{presetMsg}</p> : null}
          </div>
          {items.map((it, i) => {
            const missing = itemMissing(it);
            return (
              <div
                key={it.key}
                className="space-y-3 rounded-xl border border-line p-3"
                data-testid={`quote-item-${i}`}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) autoSave(it);
                }}
              >
                <p className="text-sm font-semibold text-ink">{ITEM_KIND_LABEL[it.kind]}</p>
                <Field label="Descripción" htmlFor={`item-${it.key}-desc`}>
                  <Input id={`item-${it.key}-desc`} value={it.description} maxLength={ITEM_DESCRIPTION_MAX} placeholder={it.kind === "licencias" ? "Microsoft 365 Empresa Estándar" : "Qué incluye"} onChange={(e) => updateItem(it.key, { description: e.target.value })} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Cantidad" htmlFor={`item-${it.key}-qty`}>
                    <Input id={`item-${it.key}-qty`} type="number" inputMode="numeric" min={1} max={10000} value={it.qty} onChange={(e) => updateItem(it.key, { qty: e.target.value })} />
                  </Field>
                  <Field label="Precio unitario (sin ITBMS)" htmlFor={`item-${it.key}-price`}>
                    <Input id={`item-${it.key}-price`} inputMode="decimal" placeholder="0.00" value={it.price} onChange={(e) => updateItem(it.key, { price: e.target.value.replace(",", ".") })} />
                  </Field>
                </div>
                <Field label="Cobro" htmlFor={`item-${it.key}-billing`}>
                  <Select id={`item-${it.key}-billing`} name={`item-${it.key}-billing`} buttons="always" value={it.billing} onChange={(e) => updateItem(it.key, { billing: e.target.value as ItemBilling })}>
                    <option value="unico">Pago único</option>
                    <option value="mensual">Mensual</option>
                  </Select>
                </Field>
                {missing.length > 0 ? <p className="text-sm text-amber-700" role="status">Falta: {missing.join(", ")}.</p> : null}
                <div className="flex flex-wrap gap-2">
                  {missing.length === 0 && !presets.some((p) => p.description === it.description.trim() && p.unitPrice === it.price.trim() && p.billing === it.billing) ? (
                    <Button variant="secondary" onClick={() => savePreset(it)} data-testid="preset-save">Guardar en Mis productos</Button>
                  ) : null}
                  <Button variant="ghost" onClick={() => setItems((list) => list.filter((x) => x.key !== it.key))}>Quitar línea</Button>
                </div>
              </div>
            );
          })}
          {items.length < MAX_ITEMS ? (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Agregar una línea">
              {ITEM_KINDS.map((k) => (
                <Button key={k} variant="secondary" className="min-h-12 w-full whitespace-normal" onClick={() => addItem(k)} data-testid={`add-item-${k}`}>
                  + {ITEM_KIND_LABEL[k]}
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">Llegaste al máximo de {MAX_ITEMS} líneas.</p>
          )}
        </section>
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
              {totals.split && Number(totals.split.oneTime.total) > 0 ? (
                <div className="space-y-1 rounded-lg bg-white p-2" data-testid="quote-one-time">
                  <div className="flex justify-between"><dt>Pago único sin ITBMS</dt><dd>{money(totals.split.oneTime.subtotal)}</dd></div>
                  <div className="flex justify-between"><dt>ITBMS</dt><dd>{money(totals.split.oneTime.itbms)}</dd></div>
                  <div className="flex justify-between font-semibold"><dt>Pago único</dt><dd>{money(totals.split.oneTime.total)}</dd></div>
                </div>
              ) : null}
              {totals.split ? (
                Number(totals.split.monthly.total) > 0 ? (
                  <div className="space-y-1 rounded-lg bg-white p-2">
                    <div className="flex justify-between"><dt>Mensualidad sin ITBMS</dt><dd>{money(totals.split.monthly.subtotal)}</dd></div>
                    <div className="flex justify-between"><dt>ITBMS</dt><dd>{money(totals.split.monthly.itbms)}</dd></div>
                    <div className="flex justify-between font-bold text-brand-dark"><dt>Mensualidad</dt><dd data-testid="quote-monthly">{money(totals.monthlyTotal)}</dd></div>
                  </div>
                ) : null
              ) : (
                <>
                  <div className="flex justify-between"><dt>ITBMS</dt><dd>{money(totals.itbms)}</dd></div>
                  <div className="flex justify-between font-bold text-brand-dark"><dt>Mensualidad</dt><dd data-testid="quote-monthly">{money(totals.monthlyTotal)}</dd></div>
                </>
              )}
              <div className="flex justify-between font-semibold"><dt>{Number(totals.monthlyTotal) > 0 ? "Primer pago" : "Total"}</dt><dd data-testid="quote-total">{money(totals.total)}</dd></div>
            </dl>
            {draft.internetLinks && draft.internetLinks.length > 0 ? <p className="mt-2 text-xs text-muted">{linkName}: precio por sede que escribiste, sin descuento combo.</p> : null}
          </>
        ) : (
          <p className="text-muted">Elige un plan, agrega sedes de Conecta u otros productos y servicios para ver el total.</p>
        )}
        {incomplete ? <p className="mt-3 text-amber-700">Completa los datos que faltan antes de crear la cotización.</p> : null}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Button variant="secondary" disabled={pending || !totals || incomplete} onClick={() => submit(false)}>Guardar borrador</Button>
          <Button disabled={pending || !totals || incomplete} onClick={() => submit(true)} data-testid="send-quote">{pending ? "…" : "Crear y enviar"}</Button>
        </div>
      </div>
    </div>
  );
}
