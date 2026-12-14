"use client";

import { buttonClasses } from "@vijor/ui";
import { useState, useTransition } from "react";

import { diagnosticLinkAction, sendDiagnosticWhatsappAction } from "@/lib/diagnostic-actions";

export interface Diagnostic {
  id: string;
  outcome: "completo" | "fallido";
  step: string;
  createdAt: string;
  answers: { users: number; sites: number; businessType: string; provider?: string; monthlyAmount?: number; problems: string[]; notes?: string } | null;
  connection: { downMbps: number | null; upMbps: number | null; latencyMs: number | null; jitterMs: number | null; lossPct: number | null; error?: string } | null;
  billUrl: string | null;
}

const PROBLEM: Record<string, string> = { se_cae: "Se cae", lento: "Va lento", wifi_no_llega: "El wifi no llega", sin_respaldo: "Sin respaldo", virus_o_robo: "Virus o robo", correo: "Correo", sin_resenas: "Pocas reseñas", otro: "Otro" };
const STEP: Record<string, string> = { preguntas: "en las preguntas", prueba: "en la prueba de conexión", factura: "en la foto de la factura", listo: "sin medir" };
const num = (v: number | null | undefined, unit: string) => (v === null || v === undefined ? "—" : `${Math.round(v * 10) / 10} ${unit}`);
const when = (iso: string) => new Date(iso).toLocaleString("es-PA", { timeZone: "America/Panama", dateStyle: "medium", timeStyle: "short" });

/** Phase O3: the lead's self-diagnoses and the link to send (sent from Vijor's WhatsApp; first contacts wait for Pablo). */
export function LeadDiagnostics({ leadId, name, phone, items, open }: { leadId: string; name: string; phone: string | null; items: Diagnostic[]; open: boolean }) {
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const first = name.split(" ")[0] ?? name;

  return (
    <div className="rounded-xl border border-line bg-white p-5" data-testid="lead-diagnostics">
      <h2 className="font-bold">Autodiagnóstico</h2>
      {items.length === 0 ? <p className="mt-1 text-xs text-muted">El cliente lo hace desde su local con el celular.</p> : null}
      <ul className="mt-2 divide-y divide-line">
        {items.map((d) => (
          <li key={d.id} className="space-y-1 py-3 text-sm" data-testid="diagnostic">
            <p className="font-medium">
              <span className={d.outcome === "completo" ? "text-green-700" : "text-amber-700"}>{d.outcome === "completo" ? "Completo" : `Sin terminar (${STEP[d.step] ?? d.step})`}</span>
              <span className="text-xs text-muted"> · {when(d.createdAt)}</span>
            </p>
            {d.answers ? (
              <p>
                {d.answers.businessType} · {d.answers.users} usuarios · {d.answers.sites} {d.answers.sites === 1 ? "sede" : "sedes"}
                {d.answers.problems.length ? ` · ${d.answers.problems.map((p) => PROBLEM[p] ?? p).join(", ")}` : ""}
              </p>
            ) : null}
            {d.answers?.provider || d.answers?.monthlyAmount ? (
              <p className="text-xs text-muted">Hoy: {d.answers.provider ?? "—"}{d.answers.monthlyAmount ? ` · $${d.answers.monthlyAmount}/mes` : ""}</p>
            ) : null}
            {d.connection ? (
              <p className="text-xs text-muted">
                {d.connection.error ? `Prueba: ${d.connection.error}` : `Bajada ${num(d.connection.downMbps, "Mbps")} · subida ${num(d.connection.upMbps, "Mbps")} · latencia ${num(d.connection.latencyMs, "ms")} · pérdida ${num(d.connection.lossPct, "%")}`}
              </p>
            ) : null}
            {d.answers?.notes ? <p className="italic">“{d.answers.notes}”</p> : null}
            {d.billUrl ? <a href={d.billUrl} target="_blank" rel="noopener" className="text-brand hover:underline">Ver factura</a> : null}
          </li>
        ))}
      </ul>
      {open ? (
        <div className="mt-3 space-y-2">
          {phone ? (
            <button
              type="button"
              disabled={pending || !!sent}
              className={`${buttonClasses("primary", "md")} min-h-12 w-full justify-center`}
              data-testid="diagnostic-wa"
              onClick={() =>
                start(async () => {
                  const r = await sendDiagnosticWhatsappAction(leadId, phone, first);
                  if (r.ok) {
                    setSent(r.held ? "Quedó en Mensajes esperando autorización: el cliente no ha escrito en 24 h." : "Enviado desde el WhatsApp de Vijor.");
                    setError(null);
                  } else setError(r.message);
                })
              }
            >
              {pending ? "Enviando…" : sent ? "Enviado" : "Enviar por WhatsApp de Vijor"}
            </button>
          ) : (
            <p className="text-xs text-muted">El lead no tiene teléfono: copia el enlace.</p>
          )}
          {sent ? <p className="text-sm text-emerald-700" role="status">{sent}</p> : null}
          {!link ? (
            <button
              type="button"
              disabled={pending}
              className={`${buttonClasses("ghost", "md")} min-h-12 w-full justify-center`}
              data-testid="diagnostic-link"
              onClick={() =>
                start(async () => {
                  const r = await diagnosticLinkAction(leadId);
                  if (r.ok) {
                    setLink(r.url);
                    setError(null);
                    void navigator.clipboard?.writeText(r.url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
                  } else setError(r.message);
                })
              }
            >
              Copiar enlace
            </button>
          ) : (
            <button
              type="button"
              className={`${buttonClasses("ghost", "md")} min-h-12 w-full justify-center`}
              onClick={() => void navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}
            >
              {copied ? "¡Enlace copiado!" : "Copiar enlace"}
            </button>
          )}
          <p className="text-xs text-muted">El enlace vale 14 días.</p>
          {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
