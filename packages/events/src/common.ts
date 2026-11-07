import { z } from "zod";

/** Shared by mesa.ts and monitoreo.ts; kept apart so those two files never import each other. */
export const equipmentTypeSchema = z.enum(["computadora", "laptop", "servidor", "router", "switch", "ap", "impresora", "ups", "camara", "otro"]);

/** A1 (D29): role of the optional contact that receives security and personal-data notices; ventas writes it, notificaciones reads it. */
export const SECURITY_CONTACT_ROLE = "Seguridad y datos personales";
