/**
 * Promise flags that need a real Tactical RMM behind them (CONTRACT N35): they cannot be switched ON while monitoreo
 * runs in simulated mode; switching them OFF always works.
 */
export const RMM_DEPENDENT_FLAGS: readonly string[] = [
  "monitoreo_antivirus",
  "respaldo_nube",
  "usuario_adicional_automatico",
  "confidencialidad_bitacora",
  "respaldo_probado_mensual",
];

export function isRmmDependentFlag(key: string): boolean {
  return RMM_DEPENDENT_FLAGS.includes(key);
}

export const RMM_REQUIRED = "Requiere Tactical RMM conectado";

/**
 * Promise flags with no control implemented yet (A1 §0.4): their switch stays disabled whatever the environment, until
 * the phase that builds the control removes them from this list. Phase 4 built the billing controls of
 * `precio_congelado_12m` and `salida_por_sla` (they now follow `billingLock`). `mfa_cuentas` needs the MFA report of
 * the customer's Microsoft 365 accounts (Graph), not built yet; Phase 7 added only its prerequisites (portal MFA +
 * real Graph, `mfaLock`, evaluated after this check). It stays here until that report exists (Phase 7 CONTRACT §0.4).
 * Switching OFF stays possible (same pattern as N35).
 */
export const NO_CONTROL_FLAGS: readonly string[] = ["mfa_cuentas"];

export function isNoControlFlag(key: string): boolean {
  return NO_CONTROL_FLAGS.includes(key);
}

export const NO_CONTROL = "Sin control implementado: no se puede publicar todavía";

/** The part of facturacion's `GET /status` the billing lock reads (Phase 4 CONTRACT §7.1). */
export interface BillingLockStatus {
  envName: string;
  billingEnabled: boolean;
  paymentsMode: string;
  pacMode: string;
  gateways: readonly string[];
}

/** Flags whose control lives in facturacion (Phase 4 §10.1, §17 B5). `usuario_adicional_automatico` stays RMM-dependent. */
export const BILLING_FLAGS: readonly string[] = ["cobro_automatico", "garantia_primer_mes", "combo_10", "precio_congelado_12m", "salida_por_sla"];

export function isBillingFlag(key: string): boolean {
  return BILLING_FLAGS.includes(key);
}

export const BILLING_UNAVAILABLE = "Facturación no disponible";
export const LOCK_COBRO = "Requiere cobro real por tarjeta y ACH y facturación electrónica real";
export const LOCK_GARANTIA = "Requiere cobros y facturación electrónica reales";
export const LOCK_PAC = "Requiere facturación electrónica real";

const DEV_ENVS: readonly string[] = ["dev", "test"];

/**
 * Why a billing flag cannot be switched ON with this facturacion status, or null when it can (§10.1 table, §17 B5).
 * In dev/test (facturacion `/status.envName`) the billing flags are unlocked: demo:phase4 proves their control there.
 * Outside dev/test the switch to ON needs the real modes of the table. `status` null = `/status` failed → locked.
 * Flags outside `BILLING_FLAGS` → null (other locks apply to them). The lock is UI-only (owner item O13).
 */
export function billingLock(flag: string, status: BillingLockStatus | null): string | null {
  if (!isBillingFlag(flag)) return null;
  if (!status) return BILLING_UNAVAILABLE;
  if (DEV_ENVS.includes(status.envName)) return null;
  const pacReal = status.billingEnabled && status.pacMode === "real";
  const payReal = pacReal && status.paymentsMode === "real";
  switch (flag) {
    case "cobro_automatico":
      return payReal && status.gateways.includes("tarjeta") && status.gateways.includes("ach") ? null : LOCK_COBRO;
    case "garantia_primer_mes":
      return payReal && status.gateways.length > 0 ? null : LOCK_GARANTIA;
    default:
      // combo_10, precio_congelado_12m, salida_por_sla
      return pacReal ? null : LOCK_PAC;
  }
}

// ── Phase 5: Microsoft 365 and the monthly report (CONTRACT §0.4, §12.2, §19 M2, M7) ───────────────────────────

/** The part of clientes' `GET /status` the Graph lock reads (§5.1). */
export interface GraphLockStatus {
  envName: string;
  graphMode: string; // "real" | "simulated" | "no_disponible"
  portalMfa: boolean;
}

/** Flags whose control is the Microsoft Graph adapter of clientes (§0.4). */
export const GRAPH_DEPENDENT_FLAGS: readonly string[] = ["m365_administrado"];

export function isGraphDependentFlag(key: string): boolean {
  return GRAPH_DEPENDENT_FLAGS.includes(key);
}

export const LOCK_GRAPH = "Requiere Microsoft Graph conectado";
export const LOCK_GRAPH_MFA = "Requiere verificación en dos pasos en el portal";

/**
 * Why a Graph-dependent flag cannot be switched ON with this clientes status, or null when it can (§12.2, 4 rows):
 * `/status` failing → LOCK_GRAPH; `graphMode` not `real` → LOCK_GRAPH in every environment (the simulated directory
 * proves the flow but is not the customer's tenant); outside dev/test a portal without MFA → LOCK_GRAPH_MFA; else null.
 */
export function graphLock(flag: string, status: GraphLockStatus | null): string | null {
  if (!isGraphDependentFlag(flag)) return null;
  if (!status) return LOCK_GRAPH;
  if (status.graphMode !== "real") return LOCK_GRAPH;
  if (!DEV_ENVS.includes(status.envName) && !status.portalMfa) return LOCK_GRAPH_MFA;
  return null;
}

// ── Phase 7: portal MFA as a prerequisite of mfa_cuentas (CONTRACT §0.4, §13.4) ─────────────────────────────────

/** Flags whose prerequisites are portal MFA and the real Microsoft Graph (§13.4). They stay in NO_CONTROL_FLAGS too. */
export const MFA_FLAGS: readonly string[] = ["mfa_cuentas"];

export function isMfaFlag(key: string): boolean {
  return MFA_FLAGS.includes(key);
}

/**
 * Phase 7 (CONTRACT §0.4): PREREQUISITE lock of mfa_cuentas — portal MFA enforced AND the real Microsoft Graph.
 * Evaluated after the no-control check, so in Phase 7 the visible text stays NO_CONTROL; when a later change adds the
 * Graph MFA report and empties NO_CONTROL_FLAGS, this lock is already in place. No dev/test exemption (6 rows, T-MFA):
 * not an MFA flag → null; clientes `/status` failing → LOCK_GRAPH; portal MFA off → LOCK_GRAPH_MFA; Graph not real →
 * LOCK_GRAPH; else null.
 */
export function mfaLock(flag: string, status: GraphLockStatus | null): string | null {
  if (!isMfaFlag(flag)) return null;
  if (!status) return LOCK_GRAPH;
  if (!status.portalMfa) return LOCK_GRAPH_MFA;
  if (status.graphMode !== "real") return LOCK_GRAPH;
  return null;
}

/** The statuses the report lock reads: reportes, notificaciones and monitoreo `GET /status` (null = failed). */
export interface ReportLockStatuses {
  reportes: { envName: string; reportsEnabled: boolean; storageOk: boolean; gotenbergOk: boolean } | null;
  notificaciones: { whatsappMode: string; emailMode: string } | null;
  /** monitoreo exposes the RMM mode as `mode` ("real" | "simulated"). */
  monitoreo: { mode: string } | null;
}

/** Flags whose control is the monthly report of reportes (§0.4). */
export const REPORT_FLAGS: readonly string[] = ["reporte_mensual"];

export function isReportFlag(key: string): boolean {
  return REPORT_FLAGS.includes(key);
}

export const REPORTES_UNAVAILABLE = "Reportes no disponible";
export const LOCK_REPORTE = "Requiere WhatsApp, correo y Tactical RMM reales";
export const LOCK_REPORTE_OFF = "Reportes apagados o sin almacenamiento";

/**
 * Why a report flag cannot be switched ON, or null when it can (§12.2, §19 M2, 5 rows): any status failing →
 * REPORTES_UNAVAILABLE; dev/test (reportes `envName`) → null (demo:phase5 proves the day-1 send there); reports off or
 * storage/Gotenberg down → LOCK_REPORTE_OFF; WhatsApp, e-mail and the RMM (backups and devices of the report) must be
 * real → LOCK_REPORTE; else null. UI-only, like `billingLock`.
 */
export function reportLock(flag: string, s: ReportLockStatuses): string | null {
  if (!isReportFlag(flag)) return null;
  if (!s.reportes || !s.notificaciones || !s.monitoreo) return REPORTES_UNAVAILABLE;
  if (DEV_ENVS.includes(s.reportes.envName)) return null;
  if (!s.reportes.reportsEnabled || !(s.reportes.storageOk && s.reportes.gotenbergOk)) return LOCK_REPORTE_OFF;
  const real = s.notificaciones.whatsappMode === "real" && s.notificaciones.emailMode === "real" && s.monitoreo.mode === "real";
  return real ? null : LOCK_REPORTE;
}
