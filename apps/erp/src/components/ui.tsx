import type { ReactNode } from "react";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string | undefined; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </div>
  );
}

const tones: Record<string, string> = {
  nuevo: "bg-slate-100 text-slate-700",
  visita: "bg-blue-100 text-blue-800",
  cotizado: "bg-amber-100 text-amber-800",
  contrato: "bg-violet-100 text-violet-800",
  ganado: "bg-green-100 text-green-800",
  perdido: "bg-red-100 text-red-800",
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
};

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
