import { BadRequestException, type PipeTransform } from "@nestjs/common";
import { type ZodTypeAny, z } from "zod";

import { MESSAGES } from "../application/support.js";
import { ACCOUNT_KINDS, SOURCE_STATUSES } from "../infrastructure/db/index.js";

const plural = (n: number | bigint, one: string, many: string): string => `${String(n)} ${Number(n) === 1 ? one : many}`;

/**
 * Spanish replacement of Zod's default (English) issue texts. A message written in a schema (`.regex(re, "…")`,
 * `.min(n, "…")`) still wins: Zod 3 only asks the error map when the check carries no message of its own.
 */
export const spanishErrorMap: z.ZodErrorMap = (issue) => {
  switch (issue.code) {
    case z.ZodIssueCode.invalid_type:
      return { message: issue.received === "undefined" ? "Este dato es obligatorio." : "El tipo de dato no es válido." };
    case z.ZodIssueCode.unrecognized_keys:
      return { message: `Campos no permitidos: ${issue.keys.join(", ")}.` };
    case z.ZodIssueCode.invalid_enum_value:
      return { message: `Valor no permitido. Opciones: ${issue.options.map(String).join(", ")}.` };
    case z.ZodIssueCode.invalid_string:
      return { message: "El formato no es válido." };
    case z.ZodIssueCode.invalid_date:
      return { message: "La fecha no es válida." };
    case z.ZodIssueCode.too_small: {
      const n = issue.minimum;
      if (issue.type === "string") return { message: `Debe tener al menos ${plural(n, "carácter", "caracteres")}.` };
      if (issue.type === "array") return { message: `Debe tener al menos ${plural(n, "elemento", "elementos")}.` };
      return { message: `Debe ser ${issue.inclusive ? "mayor o igual a" : "mayor que"} ${String(n)}.` };
    }
    case z.ZodIssueCode.too_big: {
      const n = issue.maximum;
      if (issue.type === "string") return { message: `Admite hasta ${plural(n, "carácter", "caracteres")}.` };
      if (issue.type === "array") return { message: `Admite hasta ${plural(n, "elemento", "elementos")}.` };
      return { message: `Debe ser ${issue.inclusive ? "menor o igual a" : "menor que"} ${String(n)}.` };
    }
    default:
      return { message: "El valor no es válido." };
  }
};

/**
 * Zod DTOs of contabilidad (CONTRACT §5.1); every object `.strict()`. The pipe answers problem details whose `message`
 * is the Spanish text of the first issue and whose `code` is `periodo_invalido`, `motivo_requerido` or `datos_invalidos`;
 * every `errors[i].message` is Spanish too (schema texts or `spanishErrorMap`).
 */
export class SpanishZodPipe<T extends ZodTypeAny> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value ?? {}, { errorMap: spanishErrorMap });
    if (result.success) return result.data as z.infer<T>;
    const errors = result.error.issues.map((i) => {
      const field = String(i.path[0] ?? "");
      const code = field === "reason" ? "motivo_requerido" : ["period", "from", "to"].includes(field) ? "periodo_invalido" : "datos_invalidos";
      return { path: i.path.join("."), code, message: code === "datos_invalidos" ? i.message : MESSAGES[code] };
    });
    const first = errors[0];
    throw new BadRequestException({ message: first?.code === "datos_invalidos" ? MESSAGES.datos_invalidos : (first?.message ?? MESSAGES.datos_invalidos), code: first?.code ?? "datos_invalidos", errors });
  }
}

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "El período debe tener el formato AAAA-MM.");
const day = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "La fecha debe tener el formato AAAA-MM-DD.");
const reason = z.string().trim().min(10, "Escribe un motivo de al menos 10 caracteres.").max(500, "El motivo admite hasta 500 caracteres.");
const code = z.string().regex(/^[0-9]{3,8}$/, "El código de cuenta debe tener de 3 a 8 dígitos.");
const name = z.string().trim().min(3, "El nombre debe tener al menos 3 caracteres.").max(120, "El nombre admite hasta 120 caracteres.");

export const createAccountBody = z.object({ code, name, kind: z.enum(ACCOUNT_KINDS) }).strict();
export type CreateAccountBody = z.infer<typeof createAccountBody>;

export const updateAccountBody = z
  .object({ name: name.optional(), active: z.boolean().optional(), code: code.optional(), kind: z.enum(ACCOUNT_KINDS).optional() })
  .strict();
export type UpdateAccountBody = z.infer<typeof updateAccountBody>;

export const setRoleBody = z.object({ accountId: z.string().uuid().nullable() }).strict();
export type SetRoleBody = z.infer<typeof setRoleBody>;

const bool = z.enum(["true", "false"]).transform((v) => v === "true");
export const entriesQuery = z
  .object({
    period: period.optional(),
    account: code.optional(),
    thirdParty: z.string().uuid().optional(),
    kind: z.enum(["automatico", "reverso"]).optional(),
    late: bool.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.string().regex(/^\d{4}-\d{2}-\d{2}\|AS-\d{4}-\d+$/).optional(),
  })
  .strict();
export type EntriesQueryDto = z.infer<typeof entriesQuery>;

export const reverseBody = z.object({ reason, repost: z.boolean().default(false) }).strict();
export type ReverseBody = z.infer<typeof reverseBody>;

export const sourceDocumentsQuery = z.object({ status: z.enum(SOURCE_STATUSES).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict();
export type SourceDocumentsQuery = z.infer<typeof sourceDocumentsQuery>;

export const dismissBody = z.object({ reason }).strict();
export type DismissBody = z.infer<typeof dismissBody>;

export const closeBody = z.object({ at: z.string().datetime({ offset: true }).optional() }).strict();
export type CloseBody = z.infer<typeof closeBody>;

export const reopenBody = z.object({ reason }).strict();
export type ReopenBody = z.infer<typeof reopenBody>;

export const rangeQuery = z.object({ from: period, to: period }).strict();
export type RangeQuery = z.infer<typeof rangeQuery>;

export const ledgerQuery = z.object({ account: code, from: period, to: period }).strict();
export type LedgerQuery = z.infer<typeof ledgerQuery>;

export const receivablesQuery = z.object({ at: day.optional() }).strict();
export type ReceivablesQuery = z.infer<typeof receivablesQuery>;

export const devOutboxQuery = z.object({ subject: z.string().min(1).max(120).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict();
export type DevOutboxQuery = z.infer<typeof devOutboxQuery>;

export const UUID_PARAM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
