import { StreamableFile } from "@nestjs/common";
import { z } from "zod";

import { REPORT_STATUSES } from "../infrastructure/db/index.js";

/** Zod DTOs of reportes (CONTRACT §5.5); every object `.strict()`. */
export const orEmpty = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => v ?? {}, s);

const day = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "fecha YYYY-MM-DD");
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "periodo YYYY-MM");

export const accessLogQuery = z
  .object({
    quien: z.enum(["vijor", "equipo", "todos"]).default("todos"),
    desde: day.optional(),
    hasta: day.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(300).optional(),
  })
  .strict();
export type AccessLogQuery = z.infer<typeof accessLogQuery>;

export const reportsListQuery = z.object({ period: period.optional(), status: z.enum(REPORT_STATUSES).optional() }).strict();
export type ReportsListQuery = z.infer<typeof reportsListQuery>;

export const jobsBody = z.object({ at: z.string().datetime({ offset: true }).optional() }).strict();
export type JobsBody = z.infer<typeof jobsBody>;

export const devRunBody = z
  .object({ at: z.string().datetime({ offset: true }), accountId: z.string().uuid().optional(), simulateFailure: z.boolean().optional() })
  .strict();
export type DevRunBody = z.infer<typeof devRunBody>;

/** `{ accountId }` or `{ prefix }` — exactly one (D29). */
export const devHoldBody = z
  .object({ accountId: z.string().uuid().optional(), prefix: z.string().regex(/^TEST .{1,40}$/, "El prefijo debe empezar con «TEST »").optional() })
  .strict()
  .refine((b) => (b.accountId === undefined) !== (b.prefix === undefined), { message: "Indica una cuenta o un prefijo, solo uno de los dos.", path: ["accountId"] });
export type DevHoldBody = z.infer<typeof devHoldBody>;

export const previewQuery = z.object({ accountId: z.string().uuid(), period }).strict();
export type PreviewQuery = z.infer<typeof previewQuery>;

export const devOutboxQuery = z.object({ subject: z.string().min(1).max(120).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict();
export type DevOutboxQuery = z.infer<typeof devOutboxQuery>;

export const UUID_PARAM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A report PDF as a download (`content-disposition: attachment`). */
export function pdfFile(buffer: Buffer, filename: string): StreamableFile {
  return new StreamableFile(buffer, { type: "application/pdf", disposition: `attachment; filename="${filename}"`, length: buffer.length });
}
