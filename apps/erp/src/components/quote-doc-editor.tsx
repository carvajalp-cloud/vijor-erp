"use client";

import { Button, Input } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { type QuoteDraft, type QuoteTotals, deletePresetAction, markPresetsUsedAction, previewQuoteAction, savePresetAction, updateQuoteAction } from "@/lib/actions";
import { dateTime, money } from "@/lib/format";
import { DEFAULT_BILLING, ITEM_DESCRIPTION_MAX, ITEM_KIND_LABEL, ITEM_KINDS, type ItemDraft, MAX_ITEMS, type Preset, type QuoteInitial, guessKind, initialItems, itemLines, itemMissing } from "@/lib/quote-items";

interface Props {
  quoteId: string;
  number: string;
  validUntil: string;
  customer: string;
  contact: string;
  initial: QuoteInitial | undefined;
  presets: Preset[];
}

const fold = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const chip = (on: boolean) => `rounded-full border px-2 py-0.5 text-[11px] ${on ? "border-brand bg-brand/10 text-brand-dark" : "border-line text-muted"}`;

/**
 * Pablo 19-12: a product quote is edited on a page that looks like the one the customer gets (number, «Para», «Detalle»
 * table, totals in the PDF's order). Totals come from ventas (preview), never computed here; a line's total is shown
 * from the preview when it lines up with the items.
 */
export function QuoteDocEditor({ quoteId, number, validUntil, customer, contact, initial, presets: presetsIn }: Props) {
  const router = useRouter();
  const nextKey = useRef(1);
  const [items, setItems] = useState<ItemDraft[]>(() => initialItems(initial, () => nextKey.current++));
  const [noItbms, setNoItbms] = useState(initial?.withoutItbms ?? false);
  const [presets, setPresets] = useState<Preset[]>(presetsIn);
  const [usedPresets, setUsedPresets] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [totals, setTotals] = useState<QuoteTotals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const lines = itemLines(items);
  const incomplete = items.some((i) => itemMissing(i).length > 0);
  const draft: QuoteDraft = { internetSites: [], internetLinks: [], ...(lines.length > 0 ? { items: lines } : {}), includeInstallation: false, ...(noItbms ? { withoutItbms: true } : {}) };
  const draftKey = JSON.stringify(draft);

  useEffect(() => {
    if (lines.length === 0) {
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

  // a complete line whose product is not in «Mis productos» yet is saved there
  const autoSave = (it: ItemDraft) => {
    if (itemMissing(it).length > 0 || presets.some((p) => fold(p.description) === fold(it.description))) return;
    void savePresetAction({ kind: it.kind, description: it.description.trim(), unitPrice: it.price.trim(), billing: it.billing }).then((r) => {
      if (r.ok) setPresets((list) => [r.preset, ...list.filter((p) => p.id !== r.preset.id)]);
    });
  };
  const updateItem = (key: number, patch: Partial<ItemDraft>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const removeItem = (key: number) => setItems((list) => list.filter((x) => x.key !== key));
  const addPreset = (p: Preset) => {
    if (items.length >= MAX_ITEMS) return;
    setItems((list) => [...list, { key: nextKey.current++, kind: p.kind, description: p.description, qty: "1", price: p.unitPrice, billing: p.billing }]);
    setUsedPresets((u) => (u.includes(p.id) ? u : [...u, p.id]));
    setQuery("");
  };
  const addTyped = () => {
    const d = query.trim();
    if (!d || items.length >= MAX_ITEMS) return;
    const known = presets.find((p) => fold(p.description) === fold(d));
    if (known) return addPreset(known);
    const key = nextKey.current++;
    const kind = guessKind(d);
    setItems((list) => [...list, { key, kind, description: d.slice(0, ITEM_DESCRIPTION_MAX), qty: "1", price: "", billing: DEFAULT_BILLING[kind] }]);
    setQuery("");
    setTimeout(() => document.getElementById(`item-${key}-price`)?.focus(), 50);
  };
  const removePreset = (p: Preset) => {
    void deletePresetAction(p.id).then((r) => {
      if (r.ok) setPresets((list) => list.filter((x) => x.id !== p.id));
    });
  };
  const shown = query.trim() ? presets.filter((p) => fold(p.description).includes(fold(query))) : presets.slice(0, 8);

  function submit(send: boolean) {
    setSaved(null);
    start(async () => {
      for (const it of items) autoSave(it);
      const r = await updateQuoteAction(quoteId, draft, send);
      if (!r.ok) {
        setError(r.message);
        return;
      }
      if (usedPresets.length > 0) void markPresetsUsedAction(usedPresets);
      setSaved(send ? "Guardada y enviada al cliente." : "Cambios guardados.");
      router.refresh();
    });
  }

  // the preview's line totals, when they line up one to one with the items
  const lineTotal = (i: number): string | null => (totals && totals.lines.length === items.length ? (totals.lines[i]?.lineTotal ?? null) : null);
  const s = totals?.split;

  return (
    <article className="overflow-hidden rounded-xl border border-line bg-white shadow-sm" data-testid="quote-doc">
      <header className="flex flex-wrap items-end justify-between gap-2 border-b-4 border-brand px-5 pb-3 pt-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-brand-dark">Vijor Networks</p>
          <h2 className="text-xl font-bold text-ink">Cotización {number}</h2>
        </div>
        <p className="text-xs text-muted">Válida hasta {dateTime(validUntil)}</p>
      </header>
      <div className="px-5 pt-4 text-sm">
        <p className="text-xs uppercase tracking-wide text-muted">Para</p>
        <p className="font-semibold text-ink">{customer}</p>
        {contact ? <p className="text-muted">{contact}</p> : null}
      </div>

      <section className="px-5 pt-5" aria-labelledby="doc-detail">
        <h3 id="doc-detail" className="border-b border-line pb-1 text-sm font-semibold uppercase tracking-wide text-brand-dark">Detalle <span className="font-normal normal-case text-muted">· precios sin ITBMS</span></h3>
        <div className="hidden grid-cols-[1fr_5rem_7rem_7rem_2rem] gap-2 border-b border-line py-2 text-xs font-semibold text-muted md:grid">
          <span>Concepto</span><span className="text-right">Cant.</span><span className="text-right">Precio</span><span className="text-right">Total</span><span />
        </div>
        <ul className="divide-y divide-line">
          {items.map((it, i) => {
            const missing = itemMissing(it);
            const total = lineTotal(i);
            return (
              <li
                key={it.key}
                className="py-3"
                data-testid={`quote-item-${i}`}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) autoSave(it);
                }}
              >
                <div className="grid grid-cols-[1fr_2.5rem] gap-2 md:grid-cols-[1fr_5rem_7rem_7rem_2rem] md:items-start">
                  <div className="space-y-1.5">
                    <Input id={`item-${it.key}-desc`} aria-label="Concepto" value={it.description} maxLength={ITEM_DESCRIPTION_MAX} onChange={(e) => updateItem(it.key, { description: e.target.value })} />
                    <div className="flex flex-wrap gap-1" role="group" aria-label="Tipo y cobro">
                      {(["unico", "mensual"] as const).map((b) => (
                        <button key={b} type="button" aria-pressed={it.billing === b} className={chip(it.billing === b)} onClick={() => updateItem(it.key, { billing: b })}>{b === "unico" ? "Pago único" : "Mensual"}</button>
                      ))}
                      <span className="mx-0.5 self-center text-line">|</span>
                      {ITEM_KINDS.map((k) => (
                        <button key={k} type="button" aria-pressed={it.kind === k} className={chip(it.kind === k)} onClick={() => updateItem(it.key, { kind: k })}>{ITEM_KIND_LABEL[k]}</button>
                      ))}
                    </div>
                  </div>
                  <button type="button" aria-label="Quitar línea" className="min-h-12 text-lg text-muted hover:text-red-700 md:order-last" onClick={() => removeItem(it.key)}>×</button>
                  <div className="col-span-2 grid grid-cols-3 gap-2 md:contents">
                    <Input id={`item-${it.key}-qty`} aria-label="Cantidad" className="text-right" type="number" inputMode="numeric" min={1} max={10000} value={it.qty} onChange={(e) => updateItem(it.key, { qty: e.target.value })} />
                    <Input id={`item-${it.key}-price`} aria-label="Precio unitario" className="text-right" inputMode="decimal" placeholder="Precio c/u" value={it.price} onChange={(e) => updateItem(it.key, { price: e.target.value.replace(",", ".") })} />
                    <p className="flex min-h-12 items-center justify-end font-semibold text-ink" data-testid={`quote-item-${i}-total`}>{total ? money(total) : "—"}</p>
                  </div>
                </div>
                {missing.length > 0 ? <p className="mt-1 text-xs text-amber-700" role="status">Falta: {missing.join(", ")}.</p> : null}
              </li>
            );
          })}
        </ul>
        {items.length < MAX_ITEMS ? (
          <div className="space-y-2 rounded-lg border border-dashed border-line bg-slate-50 p-3">
            <div className="flex gap-2">
              <Input
                aria-label="Producto"
                placeholder="Agregar producto…"
                maxLength={ITEM_DESCRIPTION_MAX}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addTyped();
                  }
                }}
                data-testid="product-input"
              />
              <Button className="min-h-12 shrink-0" disabled={!query.trim()} onClick={addTyped} data-testid="product-add">Agregar</Button>
            </div>
            {shown.length > 0 ? (
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-auto" data-testid="presets">
                {shown.map((p) => (
                  <span key={p.id} className="inline-flex items-stretch overflow-hidden rounded-full border border-line bg-white text-xs">
                    <button type="button" className="min-h-9 px-2.5 text-left hover:bg-brand/10" onClick={() => addPreset(p)} data-testid="preset-add">
                      + {p.description} <span className="text-muted">· {money(p.unitPrice)}{p.billing === "mensual" ? "/mes" : ""}</span>
                    </button>
                    <button type="button" aria-label={`Quitar ${p.description} de Mis productos`} className="min-h-9 border-l border-line px-2 text-muted hover:bg-red-50 hover:text-red-700" onClick={() => removePreset(p)}>×</button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-muted">Máximo {MAX_ITEMS} líneas.</p>
        )}
      </section>

      <section className="px-5 py-5" aria-label="Totales">
        <div className="ml-auto max-w-sm space-y-3 text-sm">
          <div className="flex justify-end gap-1.5" role="group" aria-label="ITBMS">
            {[false, true].map((v) => (
              <button key={String(v)} type="button" aria-pressed={noItbms === v} className={`rounded-full border px-3 py-1.5 text-xs ${noItbms === v ? "border-brand bg-brand/10 text-brand-dark" : "border-line bg-white text-muted"}`} onClick={() => setNoItbms(v)} data-testid={v ? "quote-no-itbms" : "quote-with-itbms"}>
                {v ? "Sin ITBMS" : "Con ITBMS"}
              </button>
            ))}
          </div>
          {error ? <p className="text-red-600" role="alert">{error}</p> : null}
          {totals ? (
            <dl className="space-y-1">
              <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(totals.subtotal)}</dd></div>
              <div className="flex justify-between"><dt>ITBMS</dt><dd>{money(totals.itbms)}</dd></div>
              <div className="flex justify-between border-t-2 border-ink pt-1 text-base font-bold"><dt>{Number(totals.monthlyTotal) > 0 ? "Primer pago" : "Total (pago único)"}</dt><dd data-testid="quote-total">{money(totals.total)}</dd></div>
              {Number(totals.monthlyTotal) > 0 ? <div className="flex justify-between font-semibold text-brand-dark"><dt>Mensualidad (ITBMS incluido)</dt><dd data-testid="quote-monthly">{money(totals.monthlyTotal)}</dd></div> : null}
              {s && Number(s.oneTime.total) > 0 && Number(s.monthly.total) > 0 ? (
                <p className="pt-1 text-xs text-muted">Pago único {money(s.oneTime.total)} · mensual {money(s.monthly.total)}</p>
              ) : null}
            </dl>
          ) : (
            <p className="text-right text-muted">Agrega productos para ver el total.</p>
          )}
        </div>
      </section>

      <footer className="sticky bottom-0 flex flex-col gap-2 border-t border-line bg-white/95 px-5 py-3 backdrop-blur sm:flex-row sm:items-center sm:justify-end">
        {incomplete ? <p className="text-xs text-amber-700 sm:mr-auto">Completa los datos que faltan para guardar.</p> : saved ? <p className="text-xs text-brand-dark sm:mr-auto" role="status">{saved}</p> : <p className="text-xs text-muted sm:mr-auto">El número y el enlace del cliente no cambian.</p>}
        <Button variant="secondary" disabled={pending || !totals || incomplete} onClick={() => submit(false)} data-testid="save-quote">Guardar cambios</Button>
        <Button disabled={pending || !totals || incomplete} onClick={() => submit(true)} data-testid="send-quote">{pending ? "…" : "Guardar y enviar"}</Button>
      </footer>
    </article>
  );
}
