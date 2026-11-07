/**
 * A1 (D24): subprocessors of Annex B (d) of the contract template 2026-11-A1. Pure data.
 * A `null` provider or country prints "Por definir"; the gate before the first real
 * signature (contract A1 §0.7 item 4) needs every row filled in. [OWNER][LEGAL]
 */
export const SUBPROCESSORS_VERSION = "2026-11-A1";

export interface Subprocessor {
  service: string;
  provider: string | null;
  purpose: string;
  country: string | null;
}

export const SUBPROCESSORS: readonly Subprocessor[] = [
  {
    service: "Administración y monitoreo remoto",
    provider: "Tactical RMM y MeshCentral (software de código abierto) en servidores de EL PROVEEDOR",
    purpose: "agentes, monitoreo, parches, inventario y sesiones remotas",
    country: null,
  },
  { service: "Respaldo en la nube (cuando el plan lo incluye)", provider: null, purpose: "copias de seguridad de los equipos cubiertos", country: null },
  { service: "Mensajería", provider: "Meta Platforms, Inc. (WhatsApp Business)", purpose: "mensajes de la mesa de ayuda y avisos", country: "Estados Unidos y otros países" },
  {
    service: "Microsoft 365 (cuando el servicio incluye su administración)",
    provider: "Microsoft Corporation",
    purpose: "administración del Microsoft 365 de EL CLIENTE",
    country: "Según la región del servicio de EL CLIENTE",
  },
  {
    service: "Alojamiento del sistema de EL PROVEEDOR",
    provider: null,
    purpose: "base de datos, documentos del servicio (contratos, fotos de visitas) y correos de avisos",
    country: null,
  },
];

export const SUBPROCESSOR_PROVIDER_PENDING = "Por definir: EL PROVEEDOR pedirá la autorización de EL CLIENTE antes de usarlo";
export const SUBPROCESSOR_COUNTRY_PENDING = "Por definir";

/** True while any row still has no provider or no country (gate of contract A1 §0.7; nothing blocks automatically, D37). */
export function hasPendingSubprocessors(list: readonly Subprocessor[] = SUBPROCESSORS): boolean {
  return list.some((s) => s.provider === null || s.country === null);
}
