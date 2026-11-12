/**
 * Content-flag locks of the catalogue (golden rule: a promise is published only when its automatic control exists).
 * Every lock is UI-only and pure (no Next import), so `flags.test.ts` runs it with vitest; the server action
 * `setFlagAction` re-reads the statuses and refuses through `flagOnRefusal` with the same text the page shows.
 */
const DEV_ENVS: readonly string[] = ["dev", "test"];

// ── Phase 8: controls reported by Vijor NetOps through integraciones (CONTRACT §6.12, §10, D11) ────────────────

/**
 * The NetOps control keys each promise needs (integraciones `GET /controls`). Tactical RMM left the ERP in Phase 8:
 * these promises now depend on Vijor NetOps reporting each control as active and real.
 */
export const NETOPS_FLAG_CONTROLS: Record<string, readonly string[]> = {
  monitoreo_antivirus: ["endpoint.antivirus"],
  respaldo_nube: ["backup.cloud"],
  respaldo_probado_mensual: ["backup.cloud", "backup.restore_test"],
  internet_lo_resolvemos: ["link.monitoring", "link.carrier_claims", "customer.notices"],
  confidencialidad_bitacora: ["audit.remote_access"],
  usuario_adicional_automatico: ["usage.monthly_count"],
};
export const NETOPS_UNAVAILABLE = "Integración con Vijor NetOps no disponible";
export const LOCK_NETOPS_SIMULATED = "Requiere Vijor NetOps conectado: la integración está en modo simulado";
export const LOCK_NETOPS_STALE = "Vijor NetOps no reporta sus controles desde hace más de 24 horas";
export const LOCK_NETOPS_CONTROL = "Requiere en Vijor NetOps el control activo"; // + ": <label>, <label>"
export const LOCK_NETOPS_SITES = "Hay sedes con Conecta sin monitoreo en Vijor NetOps";
export const LOCK_NETOPS_BILLING = "Requiere el cobro de usuarios contados activado en facturación";

/** The es-PA label of each NetOps control key (CONTRACT §3.5), used when `/controls` does not list the key at all. */
export const NETOPS_CONTROL_LABEL: Readonly<Record<string, string>> = {
  "endpoint.antivirus": "Monitoreo de antivirus en los equipos",
  "backup.cloud": "Respaldos en la nube vigilados",
  "backup.restore_test": "Prueba mensual de restauración",
  "link.monitoring": "Monitoreo de los enlaces",
  "link.carrier_claims": "Reclamo al operador",
  "customer.notices": "Avisos técnicos al cliente",
  "audit.remote_access": "Bitácora de accesos remotos",
  "usage.monthly_count": "Conteo mensual de usuarios",
  "report.technical_monthly": "Informe técnico mensual",
};

/** The control key of the monthly technical report (reportLock). */
export const REPORT_TECHNICAL_CONTROL = "report.technical_monthly";

/** One control of integraciones `GET /controls` (CONTRACT §4.1, §6.6), copied — never imported from the service. */
export interface NetopsControl {
  key: string;
  label: string;
  active: boolean;
  real: boolean;
  since?: string | null | undefined;
}

/** integraciones `GET /api/v1/controls` (`ControlsView`, CONTRACT §4.1). */
export interface ControlsView {
  mode: string; // "simulated" | "real"
  envName: string;
  source: "webhook" | "poll" | "simulador" | null;
  reportedAt: string | null;
  stale: boolean;
  controls: NetopsControl[];
  unmonitoredInternetSites: number;
  sources?: { kind: string; mode: string }[] | undefined;
}

export function isNetopsFlag(key: string): boolean {
  return Object.hasOwn(NETOPS_FLAG_CONTROLS, key);
}

/**
 * Why a NetOps-dependent flag cannot be switched ON, or null when it can (CONTRACT §6.12, T-NL, 9 rows, in order):
 * (1) not a NetOps flag → null; (2) `/controls` failing → NETOPS_UNAVAILABLE; (3) outside dev/test a simulated
 * integration → LOCK_NETOPS_SIMULATED; (4) stale report → LOCK_NETOPS_STALE; (5) a required control missing or
 * inactive, or (outside dev/test) not real → LOCK_NETOPS_CONTROL + the labels; (6) `internet_lo_resolvemos` with
 * Conecta sites NetOps does not monitor → LOCK_NETOPS_SITES; (7) `usuario_adicional_automatico` without counted-users
 * billing → LOCK_NETOPS_BILLING; (8) dev/test with the simulator's controls active → null; (9) real and fresh → null.
 */
export function netopsLock(flag: string, s: ControlsView | null, billing: { countedUsersBilling: boolean } | null): string | null {
  const required = NETOPS_FLAG_CONTROLS[flag];
  if (!required) return null;
  if (!s) return NETOPS_UNAVAILABLE;
  const dev = DEV_ENVS.includes(s.envName);
  if (!dev && s.mode !== "real") return LOCK_NETOPS_SIMULATED;
  if (s.stale) return LOCK_NETOPS_STALE;
  const byKey = new Map(s.controls.map((c) => [c.key, c]));
  const failing = required.filter((k) => {
    const c = byKey.get(k);
    return !c || !c.active || (!dev && !c.real);
  });
  if (failing.length > 0) {
    return `${LOCK_NETOPS_CONTROL}: ${failing.map((k) => byKey.get(k)?.label || NETOPS_CONTROL_LABEL[k] || k).join(", ")}`;
  }
  if (flag === "internet_lo_resolvemos" && s.unmonitoredInternetSites > 0) return LOCK_NETOPS_SITES;
  if (flag === "usuario_adicional_automatico" && billing?.countedUsersBilling !== true) return LOCK_NETOPS_BILLING;
  return null;
}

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

/** Flags whose control lives in facturacion (Phase 4 §10.1, §17 B5). `usuario_adicional_automatico` follows `netopsLock`. */
export const BILLING_FLAGS: readonly string[] = ["cobro_automatico", "garantia_primer_mes", "combo_10", "precio_congelado_12m", "salida_por_sla"];

export function isBillingFlag(key: string): boolean {
  return BILLING_FLAGS.includes(key);
}

export const BILLING_UNAVAILABLE = "Facturación no disponible";
export const LOCK_COBRO = "Requiere cobro real por tarjeta y ACH y facturación electrónica real";
export const LOCK_GARANTIA = "Requiere cobros y facturación electrónica reales";
export const LOCK_PAC = "Requiere facturación electrónica real";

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

/**
 * The statuses the report lock reads: reportes and notificaciones `GET /status` and integraciones `GET /controls`
 * (Phase 8: the technical part of the report is Vijor NetOps's monthly technical report). null = the call failed.
 */
export interface ReportLockStatuses {
  reportes: { envName: string; reportsEnabled: boolean; storageOk: boolean; gotenbergOk: boolean } | null;
  notificaciones: { whatsappMode: string; emailMode: string } | null;
  netops: ControlsView | null;
}

/** Flags whose control is the monthly report of reportes (§0.4). */
export const REPORT_FLAGS: readonly string[] = ["reporte_mensual"];

export function isReportFlag(key: string): boolean {
  return REPORT_FLAGS.includes(key);
}

export const REPORTES_UNAVAILABLE = "Reportes no disponible";
export const LOCK_REPORTE = "Requiere WhatsApp, correo e informe técnico de Vijor NetOps reales";
export const LOCK_REPORTE_OFF = "Reportes apagados o sin almacenamiento";

/**
 * Why a report flag cannot be switched ON, or null when it can (Phase 5 §12.2 + Phase 8 §6.12): any status failing →
 * REPORTES_UNAVAILABLE; dev/test (reportes `envName`) → null (demo:phase5 proves the day-1 send there); reports off or
 * storage/Gotenberg down → LOCK_REPORTE_OFF; real WhatsApp and e-mail, integraciones in `real` mode and NetOps's
 * `report.technical_monthly` control active, real and fresh → null; else LOCK_REPORTE. UI-only, like `billingLock`.
 */
export function reportLock(flag: string, s: ReportLockStatuses): string | null {
  if (!isReportFlag(flag)) return null;
  if (!s.reportes || !s.notificaciones || !s.netops) return REPORTES_UNAVAILABLE;
  if (DEV_ENVS.includes(s.reportes.envName)) return null;
  if (!s.reportes.reportsEnabled || !(s.reportes.storageOk && s.reportes.gotenbergOk)) return LOCK_REPORTE_OFF;
  const technical = s.netops.controls.find((c) => c.key === REPORT_TECHNICAL_CONTROL);
  const real =
    s.notificaciones.whatsappMode === "real" &&
    s.notificaciones.emailMode === "real" &&
    s.netops.mode === "real" &&
    !s.netops.stale &&
    technical?.active === true &&
    technical.real === true;
  return real ? null : LOCK_REPORTE;
}

// ── The lock order of the catalogue and of the server action (CONTRACT §6.12) ───────────────────────────────────

/** Every status a lock may read (null = the call failed or was not made because the flag does not need it). */
export interface LockStatuses {
  clientes: GraphLockStatus | null;
  facturacion: (BillingLockStatus & { countedUsersBilling: boolean }) | null;
  controls: ControlsView | null;
  reportes: ReportLockStatuses["reportes"];
  notificaciones: ReportLockStatuses["notificaciones"];
}

/** Which statuses a flag's locks read, so the server action fetches only those before a switch to ON. */
export function lockSources(key: string): { clientes: boolean; facturacion: boolean; controls: boolean; reports: boolean } {
  return {
    clientes: isMfaFlag(key) || isGraphDependentFlag(key),
    facturacion: isBillingFlag(key) || key === "usuario_adicional_automatico",
    controls: isNetopsFlag(key) || isReportFlag(key),
    reports: isReportFlag(key),
  };
}

/**
 * The reason a flag cannot be switched ON, or null when it can (switching OFF always works). Order: no-control →
 * mfaLock → netopsLock → billingLock → graphLock ?? reportLock.
 */
export function lockReason(key: string, s: LockStatuses): string | null {
  if (isNoControlFlag(key)) return NO_CONTROL;
  return (
    mfaLock(key, s.clientes) ??
    netopsLock(key, s.controls, s.facturacion) ??
    billingLock(key, s.facturacion) ??
    graphLock(key, s.clientes) ??
    reportLock(key, { reportes: s.reportes, notificaciones: s.notificaciones, netops: s.controls })
  );
}

/**
 * The server action's re-check before a PUT to ON (CONTRACT §6.12): the refusal message, or null to go ahead. The text
 * is the page's `lockReason`; a failing status adds what could not be confirmed.
 */
export function flagOnRefusal(key: string, s: LockStatuses): string | null {
  const locked = lockReason(key, s);
  if (!locked) return null;
  if (locked === BILLING_UNAVAILABLE) return `${BILLING_UNAVAILABLE}: no pudimos confirmar el modo de la facturación.`;
  if (locked === REPORTES_UNAVAILABLE) return `${REPORTES_UNAVAILABLE}: no pudimos confirmar el estado de los reportes.`;
  if (locked === NETOPS_UNAVAILABLE) return `${NETOPS_UNAVAILABLE}: no pudimos confirmar los controles de Vijor NetOps.`;
  return `${locked}.`;
}
