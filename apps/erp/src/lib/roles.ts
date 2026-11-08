/** Role sets of CONTRACT §4 (the services decide; the ERP only hides what the user cannot do). */
export const R1: readonly string[] = ["admin", "coordinador", "tecnico"];
export const R2: readonly string[] = ["admin", "coordinador"];
export const ADMIN: readonly string[] = ["admin"];

export function hasRole(roles: readonly string[] | undefined, allowed: readonly string[]): boolean {
  return (roles ?? []).some((r) => allowed.includes(r));
}
/** Phase 6 (§13.3): Contabilidad for admin and contador; Mercadeo for admin and ventas (approval and sequences: admin). */
export const CONTA: readonly string[] = ["admin", "contador"];
export const MERC: readonly string[] = ["admin", "ventas"];
