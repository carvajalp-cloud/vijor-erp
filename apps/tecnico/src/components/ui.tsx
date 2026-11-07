import type { ReactNode } from "react";

import { t } from "@/lib/t";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string | undefined; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 gap-2">{actions}</div> : null}
    </div>
  );
}

const tones: Record<string, string> = {
  // visits
  confirmada: "bg-blue-100 text-blue-800",
  en_camino: "bg-blue-100 text-blue-800",
  en_sitio: "bg-violet-100 text-violet-800",
  hecha: "bg-green-100 text-green-800",
  no_show: "bg-red-100 text-red-800",
  cancelada: "bg-red-100 text-red-800",
  // tickets
  nuevo: "bg-slate-100 text-slate-700",
  asignado: "bg-blue-100 text-blue-800",
  en_proceso: "bg-amber-100 text-amber-800",
  esperando_cliente: "bg-slate-100 text-slate-700",
  resuelto: "bg-green-100 text-green-800",
  cerrado: "bg-slate-100 text-slate-700",
  critica: "bg-red-100 text-red-800",
  alta: "bg-amber-100 text-amber-800",
  media: "bg-blue-100 text-blue-800",
  baja: "bg-slate-100 text-slate-700",
  // SLA display state (computed by mesa)
  sla_exento: "bg-slate-100 text-slate-700",
  sla_en_curso: "bg-blue-100 text-blue-800",
  sla_en_riesgo: "bg-amber-100 text-amber-800",
  sla_pausado: "bg-slate-100 text-slate-700",
  sla_cumplido: "bg-green-100 text-green-800",
  sla_incumplido: "bg-red-100 text-red-800",
  // equipment and queue
  activo: "bg-green-100 text-green-800",
  retirado: "bg-slate-100 text-slate-700",
  desconocido: "bg-amber-100 text-amber-800",
  pending: "bg-amber-100 text-amber-800",
  blocked: "bg-slate-100 text-slate-700",
  failed: "bg-red-100 text-red-800",
  foreign: "bg-slate-200 text-slate-800",
  // A1: extra-visit quote badge
  extra_aceptada: "bg-green-100 text-green-800",
  extra_esperando: "bg-amber-100 text-amber-800",
};

const extraQuoteLabels: Readonly<Record<string, string>> = t.visits.extraQuote;

/**
 * The extra-visit badge (A1 §5.8): accepted, or waiting for the customer's acceptance. Nothing for an included visit
 * or a rejected/voided quote (the visit is then cancelled). Check-in stays possible either way (N34).
 */
export function ExtraQuoteBadge({ visit }: { visit: { billableExtra: boolean; extraQuote?: { status: string } | undefined } }) {
  if (!visit.billableExtra) return null;
  const status = visit.extraQuote?.status ?? "pendiente";
  const label = extraQuoteLabels[status];
  if (!label) return null;
  return <Pill value={status === "aceptada" ? "extra_aceptada" : "extra_esperando"} label={label} />;
}

export function Pill({ value, label }: { value: string; label?: string | undefined }) {
  return <span className={`pill ${tones[value] ?? "bg-slate-100 text-slate-700"}`}>{label ?? value}</span>;
}

export function Empty({ text }: { text: string }) {
  return <p className="rounded-xl border border-dashed border-line bg-white p-8 text-center text-sm text-muted">{text}</p>;
}

export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string | undefined }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-2xl font-extrabold text-brand-dark">{value}</p>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export type NoticeTone = "info" | "ok" | "warn" | "error";

const noticeTones: Record<NoticeTone, string> = {
  info: "border-line bg-white text-ink",
  ok: "border-green-200 bg-green-50 text-green-800",
  warn: "border-amber-200 bg-amber-50 text-amber-900",
  error: "border-red-200 bg-red-50 text-red-700",
};

/** A short message line; errors are announced as alerts, the rest as polite status updates. */
export function Notice({ tone = "info", children }: { tone?: NoticeTone | undefined; children: ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${noticeTones[tone]}`}>
      {children}
    </p>
  );
}

export function Loading() {
  return <p className="py-10 text-center text-sm text-muted">{t.shell.loading}</p>;
}

/** A white card with an optional heading, the building block of the shell pages. */
export function Panel({ title, children, className }: { title?: string | undefined; children: ReactNode; className?: string | undefined }) {
  return (
    <section className={`rounded-xl border border-line bg-white p-4 shadow-sm ${className ?? ""}`}>
      {title ? <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-muted">{title}</h2> : null}
      {children}
    </section>
  );
}
