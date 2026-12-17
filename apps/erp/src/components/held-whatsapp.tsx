"use client";

import { useState, useTransition } from "react";

import { heldWhatsappAction } from "@/lib/whatsapp-actions";

export interface HeldMessage { id: string; toAddr: string; templateCode: string | null; body: string; at: string }

/** Pablo's rule: WhatsApp that Vijor would send first waits here until an admin decides. */
export function HeldWhatsapp({ messages }: { messages: HeldMessage[] }) {
  const [gone, setGone] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const left = messages.filter((m) => !gone.includes(m.id));
  if (left.length === 0) return null;
  const decide = (id: string, decision: "autorizar" | "descartar") =>
    start(async () => {
      const r = await heldWhatsappAction(id, decision);
      if (r.ok) setGone((g) => [...g, id]);
      else setError(r.message ?? "No se pudo");
    });
  return (
    <section className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4" data-testid="held-whatsapp">
      <p className="font-semibold">Mensajes por autorizar ({left.length})</p>
      <p className="mb-3 text-xs text-muted">No salen sin tu permiso (primer contacto o tope de bienvenidas).</p>
      {error ? <p className="mb-2 text-xs text-red-600">{error}</p> : null}
      <div className="space-y-3">
        {left.map((m) => (
          <div key={m.id} className="rounded-lg border border-line bg-white p-3 text-sm">
            <p className="font-medium">→ {m.toAddr} <span className="text-xs text-muted">{m.templateCode ?? ""}</span></p>
            <pre className="my-2 whitespace-pre-wrap font-sans">{m.body}</pre>
            <div className="flex gap-2">
              <button type="button" disabled={pending} onClick={() => decide(m.id, "autorizar")} className="min-h-12 flex-1 rounded-lg bg-emerald-600 px-4 font-semibold text-white disabled:opacity-50">Enviar</button>
              <button type="button" disabled={pending} onClick={() => decide(m.id, "descartar")} className="min-h-12 flex-1 rounded-lg border border-line px-4 font-semibold disabled:opacity-50">Descartar</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
