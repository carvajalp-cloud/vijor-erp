import Link from "next/link";

import { qs } from "@/lib/params";

/**
 * Phase 6 (§13.3) labels and small pieces of the Contabilidad section. Every number, balance and decision comes from
 * contabilidad; these maps only translate its codes into Spanish of Panamá.
 */
export const CONTA_TABS = [
  { key: "asientos", label: "Asientos" },
  { key: "pendientes", label: "Pendientes" },
  { key: "cxc", label: "Cuentas por cobrar" },
  { key: "periodos", label: "Períodos" },
  { key: "plan", label: "Plan de cuentas" },
  { key: "exportar", label: "Exportar" },
] as const;
export type ContaTab = (typeof CONTA_TABS)[number]["key"];

export const ACCOUNT_KIND: Record<string, string> = { activo: "Activo", pasivo: "Pasivo", patrimonio: "Patrimonio", ingreso: "Ingreso", gasto: "Gasto" };
export const ENTRY_KIND: Record<string, string> = { automatico: "Automático", reverso: "Reverso" };
export const SOURCE_KIND: Record<string, string> = { factura: "Factura", pago: "Pago", nota_credito: "Nota de crédito", reembolso: "Reembolso" };
export const PERIOD_STATUS: Record<string, string> = { abierto: "Abierto", cerrado: "Cerrado" };
/** Why a document has no entry (§12.2 reasons, written for the person who fixes it). */
export const PENDING_REASON: Record<string, string> = {
  rol_sin_cuenta: "Falta asignar una cuenta a uno o más conceptos",
  datos_invalidos: "Los montos del documento no coinciden entre sí",
  descuadre: "El asiento no cuadra",
  documento_simulado: "Es un documento de prueba y este ambiente es producción",
  factura_desconocida: "No encontramos la factura de este documento",
  importe_cero: "Todos los importes son cero",
};

/** ITBMS note (§8.1.6, `ITBMS_NOTE`, verbatim). */
export const ITBMS_NOTE =
  "Resumen informativo de lo facturado. Pendiente revisión del contador. No incluye el ITBMS de compras (crédito fiscal). El ITBMS incluido en las comisiones de cobro no se separa.";
export const PROVISIONAL_NOTE =
  "Si el rango incluye un mes abierto, el archivo es provisional. El balance, el mayor y las cuentas por cobrar también son provisionales si hay un mes anterior abierto.";
export const CHART_REVIEW_BANNER = "Plan de cuentas inicial: pendiente revisión del contador.";
export const CLOSE_CONFIRM = "Al cerrar, nadie podrá registrar movimientos en este mes. Lo que llegue después irá al siguiente mes abierto.";
export const DISMISS_NOTE = "El documento queda sin asiento. Tu contador debe registrarlo por fuera.";

/** Export kinds of the "Exportar" tab: route segment, title and the query each one takes. */
export const EXPORT_KINDS = [
  { key: "diario", label: "Diario", query: "range" },
  { key: "balance", label: "Balance de comprobación", query: "range" },
  { key: "mayor", label: "Mayor (cuenta)", query: "ledger" },
  { key: "itbms", label: "ITBMS", query: "range" },
  { key: "itbms-detalle", label: "ITBMS por documento", query: "range" },
  { key: "cxc", label: "Cuentas por cobrar (fecha)", query: "at" },
] as const;
/** `export_log.kind` → readable file kind of the history table. */
export const EXPORT_LOG_KIND: Record<string, string> = {
  diario: "Diario",
  balance: "Balance de comprobación",
  mayor: "Mayor",
  itbms: "ITBMS",
  itbms_detalle: "ITBMS por documento",
  cxc: "Cuentas por cobrar",
};

export function ContaTabs({ active, extra = {} }: { active: ContaTab; extra?: Record<string, string> }) {
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-line" aria-label="Secciones de contabilidad" data-testid="conta-tabs">
      {CONTA_TABS.map((t) => (
        <Link
          key={t.key}
          href={`/contabilidad${qs({ tab: t.key, ...extra })}`}
          {...(t.key === active ? { "aria-current": "page" as const } : {})}
          className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${t.key === active ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Amounts as the services send them (decimal strings, 2 dp): never re-computed here. */
export function Amount({ value }: { value: string | null | undefined }) {
  if (value === null || value === undefined || value === "") return <span className="text-muted">—</span>;
  const n = Number(value);
  const text = Math.abs(n).toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <span className="tabular-nums">{n < 0 ? `−${text}` : text}</span>;
}

/** Small tag ("Reverso", "Tardío", "Prueba", "Provisional", "Cambió desde la descarga anterior"). */
export function Tag({ children, tone = "slate" }: { children: string; tone?: "slate" | "amber" | "violet" | "red" }) {
  const tones = { slate: "bg-slate-100 text-slate-700", amber: "bg-amber-100 text-amber-800", violet: "bg-violet-100 text-violet-800", red: "bg-red-100 text-red-800" } as const;
  return <span className={`pill ${tones[tone]}`}>{children}</span>;
}
