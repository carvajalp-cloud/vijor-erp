import type { ReactNode } from "react";

import type { ApiResult } from "@/lib/api";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string | undefined; actions?: ReactNode }) {
  return (
    <div className="page-head mb-6 flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-xs text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

const BLUE = "bg-blue-100 text-blue-800";
const VIOLET = "bg-violet-100 text-violet-800";
const AMBER = "bg-amber-100 text-amber-800";
const GREEN = "bg-green-100 text-green-800";
const SLATE = "bg-slate-100 text-slate-700";
const RED = "bg-red-100 text-red-800";

const tones: Record<string, string> = {
  nuevo: "bg-slate-100 text-slate-700",
  visita: "bg-blue-100 text-blue-800",
  cotizado: "bg-amber-100 text-amber-800",
  contrato: "bg-violet-100 text-violet-800",
  ganado: "bg-green-100 text-green-800",
  perdido: "bg-red-100 text-red-800",
  spam: "bg-gray-200 text-gray-700",
  borrador: "bg-slate-100 text-slate-700",
  enviada: "bg-blue-100 text-blue-800",
  enviado: "bg-blue-100 text-blue-800",
  aceptada: "bg-green-100 text-green-800",
  firmado: "bg-green-100 text-green-800",
  activo: "bg-green-100 text-green-800",
  renovado: "bg-green-100 text-green-800",
  por_vencer: "bg-amber-100 text-amber-800",
  vencida: "bg-red-100 text-red-800",
  cancelado: "bg-red-100 text-red-800",
  anulado: "bg-red-100 text-red-800",
  queued: "bg-slate-100 text-slate-700",
  sent: "bg-blue-100 text-blue-800",
  delivered: "bg-green-100 text-green-800",
  read: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
  received: "bg-violet-100 text-violet-800",
  // Phase 3: tickets, SLA, visits, monitoring (CONTRACT §9.1)
  asignado: BLUE,
  en_sitio: BLUE,
  confirmada: BLUE,
  media: BLUE,
  en_proceso: VIOLET,
  en_camino: VIOLET,
  esperando_cliente: AMBER,
  alta: AMBER,
  en_riesgo: AMBER,
  warning: AMBER,
  extra: AMBER,
  resuelto: GREEN,
  hecha: GREEN,
  cumplido: GREEN,
  en_curso: GREEN,
  up: GREEN,
  cerrado: SLATE,
  baja: SLATE,
  pausado: SLATE,
  exento: SLATE,
  unknown: SLATE,
  info: SLATE,
  retirado: SLATE,
  desconocido: SLATE,
  simulado: SLATE,
  critica: RED,
  incumplido: RED,
  no_show: RED,
  cancelada: RED,
  down: RED,
  critical: RED,
  sin_llegada: RED,
  // A1: quotes, extra visits and the security incident clock
  rechazada: RED,
  anulada: SLATE,
  pendiente: AMBER,
  en_plazo: GREEN,
  // por_vencer (AMBER) is already above: contracts and the security clock share it
  vencido: RED,
  // Phase 8
  por_aprobar: AMBER,
  aprobada: GREEN,
  al_dia: GREEN,
  hoy: AMBER,
  incidente_seguridad: RED,
  sospecha: AMBER,
  // A2: customer claims (en_plazo / por_vencer / vencido above)
  respondido: GREEN,
  escalado_asep: RED,
};

export function Pill({ value, label }: { value: string; label?: string | undefined }) {
  return <span className={`pill ${tones[value] ?? "bg-slate-100 text-slate-700"}`}>{label ?? value}</span>;
}

export function Empty({ text }: { text: string }) {
  return <p className="rounded-xl border border-dashed border-line bg-white p-8 text-center text-sm text-muted">{text}</p>;
}

export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string | undefined }) {
  return (
    <div className="rounded-xl border border-t-4 border-line bg-white p-4" style={{ borderTopColor: "var(--accent)" }}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="accent-text mt-1 text-2xl font-extrabold">{value}</p>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

/** Explicit "service down" state (trap #54): a panel never pretends there is nothing to show. */
export function Unavailable({ what }: { what: string }) {
  return <p data-testid="unavailable" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{what}: servicio no disponible en este momento.</p>;
}

/** What to show when a service answered with an error: no access (403), expired session (401), else `Unavailable`. */
export function ServiceProblem({ what, status }: { what: string; status: number | null }) {
  if (status === 403) return <p className="rounded-xl border border-line bg-white p-4 text-sm text-muted">{what}: tu usuario no tiene acceso a esta información.</p>;
  if (status === 401) return <p className="rounded-xl border border-line bg-white p-4 text-sm text-muted">{what}: tu sesión venció. Sal y vuelve a entrar.</p>;
  return <Unavailable what={what} />;
}

/** A white card with an optional title, the building block of the detail pages. */
export function Panel({ title, children, className = "", testId }: { title?: string | undefined; children: ReactNode; className?: string; testId?: string | undefined }) {
  return (
    <section className={`rounded-xl border border-line bg-white p-5 ${className}`} {...(testId ? { "data-testid": testId } : {})}>
      {title ? (
        <h2 className="flex items-center gap-2 font-bold">
          <span aria-hidden="true" className="h-4 w-1 rounded-full" style={{ background: "var(--accent)" }} />
          {title}
        </h2>
      ) : null}
      {children}
    </section>
  );
}

const BANNER_TONES = {
  info: "border-blue-200 bg-blue-50 text-blue-900",
  warning: "border-amber-300 bg-amber-50 text-amber-900",
  danger: "border-red-300 bg-red-50 text-red-900",
} as const;

/** A page-level notice (simulated mode, blind link monitoring, holiday list ending…). */
export function Banner({ tone = "info", children, testId }: { tone?: keyof typeof BANNER_TONES; children: ReactNode; testId?: string | undefined }) {
  return (
    <div role="status" className={`rounded-xl border p-4 text-sm ${BANNER_TONES[tone]}`} {...(testId ? { "data-testid": testId } : {})}>
      {children}
    </div>
  );
}

/**
 * A list loaded through `apiResult`: the explicit problem when the call failed (trap #54), a short text when empty, else
 * the rows. With `limit` (what the call asked for), a full page says that more rows exist (`more`), never silently.
 */
export function ResultRows<T>({
  result,
  what,
  empty,
  limit,
  more,
  children,
}: {
  result: ApiResult<T[]>;
  what: string;
  empty: string;
  limit?: number | undefined;
  more?: string | undefined;
  children: (rows: T[]) => ReactNode;
}) {
  if (!result.ok) {
    return (
      <div className="mt-3">
        <ServiceProblem what={what} status={result.status} />
      </div>
    );
  }
  if (result.data.length === 0) return <p className="mt-2 text-sm text-muted">{empty}</p>;
  return (
    <>
      {children(result.data)}
      {limit !== undefined && result.data.length >= limit ? (
        <p className="mt-2 text-xs text-muted" data-testid="list-truncated">
          {more ?? `Se muestran los primeros ${limit}.`}
        </p>
      ) : null}
    </>
  );
}
