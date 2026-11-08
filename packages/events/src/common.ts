import { z } from "zod";

/** Shared by mesa.ts and monitoreo.ts; kept apart so those two files never import each other. */
export const equipmentTypeSchema = z.enum(["computadora", "laptop", "servidor", "router", "switch", "ap", "impresora", "ups", "camara", "otro"]);

/** A1 (D29): role of the optional contact that receives security and personal-data notices; ventas writes it, notificaciones reads it. */
export const SECURITY_CONTACT_ROLE = "Seguridad y datos personales";

/** Phase 5 (ADR-0013): who touched a customer's data, from where; shared by every `<module>.consulta.registrada`. */
export const accessActorKindSchema = z.enum(["staff", "cliente", "sistema"]);
export const accessAppSchema = z.enum(["erp", "portal", "tecnico", "api"]);
export const customerDataResourceSchema = z.enum([
  "cuenta",
  "contratos",
  "tickets",
  "ticket",
  "equipos",
  "visitas",
  "facturas",
  "factura",
  "nota_credito",
  "medio_pago",
  "monitoreo",
  "respaldos",
  "microsoft_365",
  "reportes",
  "reporte",
  "bitacora",
  "mensajes",
  "visita",
  "sla",
]);
export const accessActionSchema = z.enum(["consulta", "descarga", "cambio"]);
export const accessActorSchema = z.object({
  kind: accessActorKindSchema,
  sub: z.string().min(1).max(120),
  name: z.string().min(1).max(120).optional(),
  email: z.string().email().max(200).optional(),
  app: accessAppSchema,
});
export const customerDataAccessSchema = z.object({
  accessId: z.string().uuid(),
  accountId: z.string().uuid(),
  actor: accessActorSchema,
  resource: customerDataResourceSchema,
  resourceId: z.string().min(1).max(120).optional(),
  /** Human reference: ticket/invoice/report number, hostname, UPN. Never a secret. */
  resourceLabel: z.string().min(1).max(120).optional(),
  action: accessActionSchema,
  at: z.string().datetime({ offset: true }),
});
export type AccessActor = z.infer<typeof accessActorSchema>;
export type CustomerDataResource = z.infer<typeof customerDataResourceSchema>;
export type AccessAction = z.infer<typeof accessActionSchema>;
export type CustomerDataAccess = z.infer<typeof customerDataAccessSchema>;
