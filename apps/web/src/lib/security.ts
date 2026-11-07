/**
 * The home "seguridad y continuidad" list (A1, D32): every concrete point is a promise behind its own
 * content flag, shown in this fixed order. Pure: the page passes the implemented flags (fail-closed:
 * a catalogo error gives an empty set and no item renders).
 */
export const SECURITY_ITEM_KEYS = ["respuesta_remota_2h", "aviso_incidentes_seguridad", "respaldo_probado_mensual", "monitoreo_antivirus", "mfa_cuentas"] as const;
export type SecurityItemKey = (typeof SECURITY_ITEM_KEYS)[number];

export function securityItems(flags: ReadonlySet<string>): SecurityItemKey[] {
  return SECURITY_ITEM_KEYS.filter((k) => flags.has(k));
}
