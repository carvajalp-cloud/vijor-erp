export * from "./envelope.js";
export * from "./common.js";
export * from "./catalogo.js";
export * from "./ventas.js";
export * from "./clientes.js";
export * from "./mesa.js";
export * from "./monitoreo.js";
export * from "./notificaciones.js";
export * from "./facturacion.js";
export * from "./reportes.js";
export * from "./contabilidad.js";
export * from "./mercadeo.js";

import { catalogoEvents } from "./catalogo.js";
import { clientesEvents } from "./clientes.js";
import { contabilidadEvents } from "./contabilidad.js";
import type { EventDefinition } from "./envelope.js";
import { facturacionEvents } from "./facturacion.js";
import { mercadeoEvents } from "./mercadeo.js";
import { mesaEvents } from "./mesa.js";
import { monitoreoEvents } from "./monitoreo.js";
import { notificacionesEvents } from "./notificaciones.js";
import { reportesEvents } from "./reportes.js";
import { ventasEvents } from "./ventas.js";

/** Every event known to the system, keyed by subject. Phases 0–6; later phases append. */
export const ALL_EVENTS: readonly EventDefinition[] = [
  ...Object.values(catalogoEvents),
  ...Object.values(ventasEvents),
  ...Object.values(clientesEvents),
  ...Object.values(mesaEvents),
  ...Object.values(monitoreoEvents),
  ...Object.values(notificacionesEvents),
  ...Object.values(facturacionEvents),
  ...Object.values(reportesEvents),
  ...Object.values(contabilidadEvents),
  ...Object.values(mercadeoEvents),
];

export const EVENTS_BY_SUBJECT: ReadonlyMap<string, EventDefinition> = new Map(ALL_EVENTS.map((e) => [e.subject, e]));

/** JetStream stream name for a module (ADR-0003): VIJOR_<MODULE>, capturing `<module>.>` */
export const streamNameFor = (module: string): string => `VIJOR_${module.toUpperCase()}`;
