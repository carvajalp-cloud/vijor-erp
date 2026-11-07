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
 * the phase that builds the control (Phase 4 billing, Phase 5 portal) removes them from this list. Switching OFF
 * stays possible (same pattern as N35).
 */
export const NO_CONTROL_FLAGS: readonly string[] = ["precio_congelado_12m", "salida_por_sla", "mfa_cuentas"];

export function isNoControlFlag(key: string): boolean {
  return NO_CONTROL_FLAGS.includes(key);
}

export const NO_CONTROL = "Sin control implementado: no se puede publicar todavía";
