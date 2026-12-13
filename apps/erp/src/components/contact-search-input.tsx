"use client";

import { Input } from "@vijor/ui";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import type { ContactMatch } from "@/lib/contact-search";

const STAGE: Record<string, string> = { nuevo: "Lead nuevo", visita: "Lead con visita", cotizado: "Lead cotizado", contrato: "Lead en contrato", ganado: "Lead ganado", perdido: "Lead perdido", spam: "Spam" };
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
export function ContactSearchInput({ id, name, value, onChange, onPick, required, placeholder, autoFocus }: { id: string; name: string; value: string; onChange: (v: string) => void; onPick: (m: ContactMatch) => void; required?: boolean; placeholder?: string; autoFocus?: boolean }) {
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
        autoFocus={autoFocus}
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
