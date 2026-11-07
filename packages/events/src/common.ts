import { z } from "zod";

/** Shared by mesa.ts and monitoreo.ts; kept apart so those two files never import each other. */
export const equipmentTypeSchema = z.enum(["computadora", "laptop", "servidor", "router", "switch", "ap", "impresora", "ups", "camara", "otro"]);
