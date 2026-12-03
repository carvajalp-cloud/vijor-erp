import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles } from "@vijor/service-kit";
import { z } from "zod";

import { ExpensesService, RECEIPT_MAX_BYTES, RECEIPT_TYPES } from "../application/expenses.service.js";
import { actorOf, fail } from "../application/support.js";
import { EXPENSE_CATEGORIES, EXPENSE_PAID_WITH } from "../domain/index.js";

import { SpanishZodPipe, UUID_PARAM } from "./dto.js";

const amount = z.string().trim().regex(/^\d{1,9}(\.\d{1,2})?$/, "importe en dólares, hasta 2 decimales");
const optText = (max: number) => z.string().trim().max(max).optional();
const expenseBody = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "fecha AAAA-MM-DD"),
    supplierName: z.string().trim().min(2, "escribe el proveedor").max(200),
    supplierRuc: optText(40),
    supplierDv: optText(4),
    documentNumber: optText(60),
    description: z.string().trim().min(2, "escribe qué compraste").max(200),
    category: z.enum(EXPENSE_CATEGORIES),
    paidWith: z.enum(EXPENSE_PAID_WITH),
    total: amount,
    itbms: amount,
  })
  .strict();
const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }).strict();

interface RawRequest extends AsyncIterable<Buffer | string> {
  headers: Record<string, string | string[] | undefined>;
}
interface RawResponse {
  setHeader(name: string, value: string | number): unknown;
  end(body: Buffer): unknown;
}
const header = (req: RawRequest, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

async function readBody(req: RawRequest, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    const b = typeof c === "string" ? Buffer.from(c) : c;
    size += b.length;
    if (size > max) throw fail.badRequest("datos_invalidos", "La foto es demasiado grande (máximo 4 MB).");
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

/** Gastos (owner 2026-12-03): record a purchase from the ERP, attach the invoice photo, list them. */
@ApiTags("contabilidad · gastos")
@Controller()
export class ExpensesController {
  constructor(@Inject(ExpensesService) private readonly expenses: ExpensesService) {}

  @Roles("admin", "contador")
  @Get("expenses/options")
  @ApiOperation({ summary: "Expense categories and ways to pay (labels for the ERP buttons)" })
  options() {
    return this.expenses.options();
  }

  @Roles("admin", "contador")
  @Get("expenses")
  list(@Query(new SpanishZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.expenses.list(q.limit);
  }

  @Roles("admin", "contador")
  @Post("expenses")
  @ApiOperation({ summary: "Record a purchase: source document `gasto` + automatic entry (expense + ITBMS paid vs bank/card/cash/payable)" })
  create(@Body(new SpanishZodPipe(expenseBody)) body: z.infer<typeof expenseBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.expenses.create(body, actorOf(user));
  }

  @Roles("admin", "contador")
  @Post("expenses/:id/receipt")
  @HttpCode(204)
  @ApiOperation({ summary: "Raw image/jpeg|png|webp or application/pdf body (≤ 4 MB): the supplier's invoice" })
  async upload(@Param("id") id: string, @Req() req: RawRequest, @CurrentUser() user: AuthUser | undefined): Promise<void> {
    if (!UUID_PARAM.test(id)) throw fail.notFound("No encontramos ese gasto.");
    const type = (header(req, "content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!RECEIPT_TYPES[type]) throw fail.badRequest("datos_invalidos", "Formato no admitido: usa una foto JPG, PNG o WebP, o un PDF.");
    const declared = Number(header(req, "content-length") ?? "0");
    if (Number.isFinite(declared) && declared > RECEIPT_MAX_BYTES) throw fail.badRequest("datos_invalidos", "La foto es demasiado grande (máximo 4 MB).");
    const bytes = await readBody(req, RECEIPT_MAX_BYTES);
    if (bytes.length === 0) throw fail.badRequest("datos_invalidos", "La foto llegó vacía.");
    await this.expenses.attachReceipt(id, type, bytes, actorOf(user));
  }

  @Roles("admin", "contador")
  @Get("expenses/:id/receipt")
  async receipt(@Param("id") id: string, @Res() res: RawResponse): Promise<void> {
    if (!UUID_PARAM.test(id)) throw fail.notFound("No encontramos ese gasto.");
    const r = await this.expenses.receipt(id);
    res.setHeader("content-type", r.contentType);
    res.setHeader("cache-control", "private, no-store");
    res.end(r.bytes);
  }
}
