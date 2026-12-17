"use client";

import { Button } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { uploadScanAction } from "@/lib/server-scan-actions";

export interface ServerItem {
  name?: string;
  os: string;
  role?: string;
  internet: boolean;
}
export interface ScanReport {
  id: string;
  size: number;
  at: string;
  byName: string | null;
}

const ROLE: Record<string, string> = { archivos: "Archivos", dominio: "Dominio y usuarios", correo: "Correo", base_datos: "Base de datos", web: "Sitio web", aplicaciones: "Programas", respaldo: "Respaldos", otro: "Otro" };
const when = (iso: string) => new Date(iso).toLocaleString("es-PA", { timeZone: "America/Panama", dateStyle: "medium", timeStyle: "short" });

/** Phase 14: the lead's servers (from /cotizar) and the free-scan report (PDF); uploading it moves the funnel. */
export function LeadServers({ leadId, servers, scans, open }: { leadId: string; servers: ServerItem[]; scans: ScanReport[]; open: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const facing = servers.filter((s) => s.internet).length;

  return (
    <div className="rounded-xl border border-line bg-white p-5" data-testid="lead-servers">
      <h2 className="font-bold">Servidores</h2>
      {servers.length > 0 ? (
        <>
          <p className="mt-1 text-xs text-muted">
            {servers.length} {servers.length === 1 ? "servidor" : "servidores"}
            {facing > 0 ? ` · ${facing} da${facing === 1 ? "" : "n"} a internet` : ""}
          </p>
          <ul className="mt-2 divide-y divide-line text-sm">
            {servers.map((s, i) => (
              <li key={i} className="flex flex-wrap gap-x-2 py-2">
                <span className="font-medium">{s.name || `Servidor ${i + 1}`}</span>
                <span className="text-muted">{s.os}{s.role ? ` · ${ROLE[s.role] ?? s.role}` : ""}</span>
                {s.internet ? <span className="text-amber-700">· da a internet</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h3 className="mt-4 text-sm font-semibold">Escaneo gratis</h3>
      {scans.length === 0 ? <p className="text-xs text-muted">Sube aquí el informe del escaneo (PDF).</p> : null}
      <ul className="mt-1 space-y-1 text-sm">
        {scans.map((r) => (
          <li key={r.id}>
            <a href={`/leads/${leadId}/escaneos/${r.id}`} target="_blank" rel="noreferrer" className="font-semibold text-brand hover:underline">
              Informe del {when(r.at)}
            </a>
            <span className="text-xs text-muted"> · {Math.max(1, Math.round(r.size / 1024))} KB{r.byName ? ` · ${r.byName}` : ""}</span>
          </li>
        ))}
      </ul>
      {open ? (
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          action={(fd) =>
            start(async () => {
              setError(null);
              const r = await uploadScanAction(leadId, fd);
              if (!r.ok) return setError(r.message);
              router.refresh();
            })
          }
        >
          <input name="file" type="file" accept="application/pdf" required className="min-h-12 text-sm" aria-label="Informe del escaneo (PDF)" />
          <Button type="submit" className="min-h-12" disabled={pending}>
            {pending ? "Subiendo…" : "Subir informe"}
          </Button>
        </form>
      ) : null}
      {error ? <p className="mt-2 text-sm text-red-600" role="alert">{error}</p> : null}
    </div>
  );
}
