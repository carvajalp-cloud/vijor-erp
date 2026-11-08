import type { ReactNode } from "react";

import { t } from "@/lib/t";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string | undefined; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">{title}</h1>
        {subtitle ? <p className="mt-1 max-w-3xl text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

const GREEN = "bg-green-100 text-green-800";
const AMBER = "bg-amber-100 text-amber-800";
const RED = "bg-red-100 text-red-800";
const BLUE = "bg-blue-100 text-blue-800";
const SLATE = "bg-slate-100 text-slate-700";

const tones: Record<string, string> = {
  nuevo: SLATE,
  asignado: BLUE,
  en_proceso: BLUE,
  esperando_cliente: AMBER,
  en_sitio: BLUE,
  resuelto: GREEN,
  cerrado: SLATE,
  pendiente: AMBER,
  vencida: RED,
  pagada: GREEN,
  acreditada: SLATE,
  online: GREEN,
  offline: RED,
  none: SLATE,
  arriba: GREEN,
  caido: RED,
  sin_datos: SLATE,
  aplicado: GREEN,
  fallido: RED,
  active: GREEN,
  blocked: SLATE,
};

export function Pill({ value, label }: { value: string; label: string }) {
  return <span className={`pill ${tones[value] ?? SLATE}`}>{label}</span>;
}

export function Panel({ title, children, className = "", testId }: { title?: string | undefined; children: ReactNode; className?: string; testId?: string | undefined }) {
  return (
    <section className={`rounded-xl border border-line bg-white p-5 ${className}`} {...(testId ? { "data-testid": testId } : {})}>
      {title ? <h2 className="mb-3 font-bold">{title}</h2> : null}
      {children}
    </section>
  );
}

export function Empty({ text, testId }: { text: string; testId?: string | undefined }) {
  return (
    <p className="rounded-xl border border-dashed border-line bg-white p-6 text-center text-sm text-muted" {...(testId ? { "data-testid": testId } : {})}>
      {text}
    </p>
  );
}

const BANNER_TONES = {
  info: "border-blue-200 bg-blue-50 text-blue-900",
  warning: "border-amber-300 bg-amber-50 text-amber-900",
  danger: "border-red-300 bg-red-50 text-red-900",
  success: "border-green-300 bg-green-50 text-green-900",
} as const;

export function Banner({ tone = "info", children, testId }: { tone?: keyof typeof BANNER_TONES; children: ReactNode; testId?: string | undefined }) {
  return (
    <div role="status" className={`rounded-xl border p-4 text-sm ${BANNER_TONES[tone]}`} {...(testId ? { "data-testid": testId } : {})}>
      {children}
    </div>
  );
}

/** A panel whose service did not answer: says so explicitly, never pretends there is nothing to show. */
export function Unavailable() {
  return (
    <p data-testid="unavailable" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
      {t("common.unavailable")}
    </p>
  );
}

export function Stat({ label, value, hint, children, testId }: { label: string; value: ReactNode; hint?: ReactNode; children?: ReactNode; testId?: string | undefined }) {
  return (
    <div className="flex flex-col rounded-xl border border-line bg-white p-5" {...(testId ? { "data-testid": testId } : {})}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <div className="mt-1 text-2xl font-extrabold text-brand-dark">{value}</div>
      {hint ? <div className="mt-1 text-xs text-muted">{hint}</div> : null}
      {children ? <div className="mt-auto pt-3 text-sm">{children}</div> : null}
    </div>
  );
}
