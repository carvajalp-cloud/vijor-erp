/**
 * Promise flags that need a real Tactical RMM behind them (CONTRACT N35): they cannot be switched ON while monitoreo
 * runs in simulated mode; switching them OFF always works.
 */
export const RMM_DEPENDENT_FLAGS: readonly string[] = [
  "monitoreo_antivirus",
  "respaldo_nube",
  "usuario_adicional_automatico",
  "confidencialidad_bitacora",
];

export function isRmmDependentFlag(key: string): boolean {
  return RMM_DEPENDENT_FLAGS.includes(key);
}

export const RMM_REQUIRED = "Requiere Tactical RMM conectado";
