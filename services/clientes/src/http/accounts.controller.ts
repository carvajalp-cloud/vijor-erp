import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ClientesConsultaRegistrada, CuentaActualizada, MicrosoftUsuarioCambiado, UsuariosActualizados } from "@vijor/events";
import { type AuthUser, type BaseEnv, CurrentUser, CustomerData, ENV, Public, Roles, ZodValidationPipe } from "@vijor/service-kit";
import { z } from "zod";

import { AccountsService } from "../application/accounts.service.js";
import { FixturesService } from "../application/fixtures.service.js";

const uuid = z.string().uuid();
const accountStatus = z.enum(["activo", "suspendido", "cancelado"]).optional();
const contractStatus = z.enum(["activo", "por_vencer", "renovado", "cancelado"]).optional();
/** Phase 4 (CONTRACT §7.2.2): exit kind and last day of service; the rules live in `cancellationPlan`. */
const cancelFields = {
  reason: z.string().trim().max(500).optional(),
  exit: z.enum(["no_renovacion", "anticipada", "salida_sla", "incumplimiento_proveedor"]).optional(),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** A2: required (true) for a Conecta contract with a resold link; only the termination form sends it. */
  terminationReviewed: z.boolean().optional(),
};
const cancelBody = z.object(cancelFields).strict();
/** Phase 4 (§7.2.3): the same body + the instant the cancellation is recorded at. */
const devCancelBody = z.object({ ...cancelFields, at: z.coerce.date() }).strict();
const devOutboxQuery = z
  .object({ subject: z.string().min(3).max(120).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
  .strict();
/** Phase 5 (§5.1): the dev portal fixture; the company must use a prefix the reportes dev sweep holds. */
const devPortalFixtureBody = z
  .object({
    company: z.string().trim().regex(/^TEST .{3,80}$/),
    email: z.string().trim().toLowerCase().email().max(200),
    password: z.string().min(12).max(64),
    m365: z.boolean().optional(),
  })
  .strict();
/** ERP "Nuevo cliente": an existing customer registered by hand (the ERP checks the fields first, in Spanish). */
const optText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
const manualAccountBody = z
  .object({
    company: z.string().trim().min(2).max(200),
    ruc: z.string().trim().min(3).max(40),
    dv: z.string().trim().min(1).max(4),
    legalRepresentative: optText(200),
    billingEmail: z.string().trim().email().max(200),
    whatsapp: z.string().trim().min(6).max(40),
    contact: z.object({ name: z.string().trim().min(2).max(200), role: optText(100), phone: optText(40), email: z.string().trim().email().max(200).optional().or(z.literal("").transform(() => undefined)) }).strict(),
    portalAccess: z.boolean().default(false),
    welcome: z.boolean().default(false),
    leadId: z.string().uuid().optional(),
  })
  .strict();
const optEmail = z.string().trim().email().max(200).optional().or(z.literal("").transform(() => undefined));
/** «Nuevo lead»: company + contact; the customer is created only when none has that name. */
const quickAccountBody = z
  .object({ company: z.string().trim().min(2).max(200), contact: z.object({ name: z.string().trim().min(2).max(200), phone: optText(40), email: optEmail }).strict() })
  .strict();
const fiscalBody = z
  .object({
    company: z.string().trim().min(2).max(200),
    ruc: z.string().trim().min(3).max(40).refine((v) => !/^PEND-/i.test(v)),
    dv: z.string().trim().min(1).max(4),
    legalRepresentative: optText(200),
    billingEmail: z.string().trim().email().max(200),
    whatsapp: z.string().trim().min(6).max(40),
  })
  .strict();
/** A1 (§5.7): the dev lifecycle run for one contract at a chosen instant. */
const devLifecycleBody = z.object({ at: z.coerce.date(), contractId: z.string().uuid() }).strict();
/**
 * N23: the subjects clientes shows in dev — account events carry contacts (and `cuenta.creada` one-time passwords).
 * `clientes.cuenta.actualizada` (Phase 4, demo step 8 §17 M4) only on explicit request and reduced to
 * `{ accountId, status, reason }`: the envelope instant is what the demo needs, never the contacts.
 */
const DEV_OUTBOX_SUBJECTS: readonly string[] = [
  UsuariosActualizados.subject,
  CuentaActualizada.subject,
  // Phase 5 (§19 B7): answered whole — neither ever carries a secret (demo step 6 searches the password string here)
  MicrosoftUsuarioCambiado.subject,
  ClientesConsultaRegistrada.subject,
];
/** Without `subject` the endpoint keeps listing only the user counts. */
const DEV_OUTBOX_DEFAULT: readonly string[] = [UsuariosActualizados.subject];
const DEV_OUTBOX_REDACTED: Readonly<Record<string, readonly string[]>> = { [CuentaActualizada.subject]: ["accountId", "status", "reason"] };
const redactDevRow = <R extends { subject: string; payload: Record<string, unknown> }>(row: R): R => {
  const keep = DEV_OUTBOX_REDACTED[row.subject];
  if (keep === undefined) return row;
  return { ...row, payload: Object.fromEntries(keep.filter((k) => k in row.payload).map((k) => [k, row.payload[k]])) };
};

@ApiTags("clientes")
@ApiBearerAuth()
@Controller()
export class AccountsController {
  constructor(
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(ENV) private readonly env: BaseEnv,
    @Inject(FixturesService) private readonly fixtures?: FixturesService,
  ) {}

  @Roles("admin", "ventas", "coordinador", "contador", "tecnico")
  @Get("accounts")
  list(@Query("status", new ZodValidationPipe(accountStatus)) status: string | undefined) {
    return this.accounts.list(status);
  }

  @Roles("admin", "ventas")
  @Post("accounts")
  @ApiOperation({ summary: "Register an existing customer by hand (ERP \"Nuevo cliente\"): account + main contact + optional portal user; publishes cuenta.creada {origin manual}" })
  create(@Body(new ZodValidationPipe(manualAccountBody)) body: z.infer<typeof manualAccountBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.accounts.createManual(body, user);
  }

  @Roles("admin", "ventas")
  @Post("accounts/quick")
  @HttpCode(200)
  @ApiOperation({ summary: "«Nuevo lead»: the customer for a company that none has yet (fiscal data pending); returns the existing one otherwise" })
  quick(@Body(new ZodValidationPipe(quickAccountBody)) body: z.infer<typeof quickAccountBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.accounts.ensureQuick(body, user);
  }

  @Roles("admin", "ventas", "contador")
  @Post("accounts/:id/fiscal")
  @HttpCode(200)
  @ApiOperation({ summary: "Company and fiscal data of a customer; publishes the new cuenta.actualizada snapshot" })
  fiscal(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(fiscalBody)) body: z.infer<typeof fiscalBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.accounts.updateFiscal(id, body, user);
  }

  @Roles("admin", "ventas", "coordinador", "contador", "tecnico")
  @Get("accounts/:id")
  @CustomerData({ resource: "cuenta", account: "param:id" })
  get(@Param("id", new ZodValidationPipe(uuid)) id: string) {
    return this.accounts.get(id);
  }

  @Roles("admin", "ventas", "coordinador", "contador")
  @Get("accounts/:id/user-counts")
  @CustomerData({ resource: "contratos", account: "param:id" })
  @ApiOperation({ summary: "Monthly user counts of the account's support contracts (uso mensual de NetOps: devices counted, through integraciones; billed = max(contracted, counted)), newest period first" })
  userCounts(@Param("id", new ZodValidationPipe(uuid)) id: string) {
    return this.accounts.userCounts(id);
  }

  @Roles("admin", "ventas", "coordinador", "contador")
  @Get("contracts")
  contracts(@Query("status", new ZodValidationPipe(contractStatus)) status: string | undefined) {
    return this.accounts.listContracts(status);
  }

  @Roles("admin")
  @Post("contracts/:id/cancel")
  @ApiOperation({
    summary:
      "Record a cancellation with its exit kind (no_renovacion | anticipada | salida_sla | incumplimiento_proveedor) and the last day of service; within 30 days of the start it is a guarantee cancellation (exit garantia, effective now, credit in billing)",
  })
  cancel(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(cancelBody)) body: z.infer<typeof cancelBody>, @CurrentUser() user: AuthUser | undefined) {
    return this.accounts.cancel(id, body, user);
  }

  @Public()
  @Post("dev/contracts/:id/cancel")
  @ApiOperation({ summary: "Dev/test only: record a cancellation as if it were `at` (same body as POST /contracts/:id/cancel; demo:phase4)" })
  devCancel(@Param("id", new ZodValidationPipe(uuid)) id: string, @Body(new ZodValidationPipe(devCancelBody)) body: z.infer<typeof devCancelBody>, @CurrentUser() user: AuthUser | undefined) {
    this.devOnly();
    const { at, ...input } = body;
    return this.accounts.cancel(id, input, user, at);
  }

  @Roles("admin")
  @Post("jobs/lifecycle")
  @ApiOperation({ summary: "Run the daily pass now: 60-day notices, renewals and the accounts whose last contract reached its effective end (the scheduler runs it at 06:15 Panamá)" })
  lifecycle() {
    return this.accounts.dailyLifecycle();
  }

  @Public()
  @Post("dev/jobs/lifecycle")
  @ApiOperation({ summary: "Dev/test only: run the daily pass for one contract (and its account) as if it were `at` (demo:a1 step 8)" })
  devLifecycle(@Body(new ZodValidationPipe(devLifecycleBody)) body: z.infer<typeof devLifecycleBody>) {
    this.devOnly();
    return this.accounts.dailyLifecycle(body.at, { contractId: body.contractId });
  }

  @Roles("admin")
  @Post("admin/republish")
  @HttpCode(200)
  @ApiOperation({ summary: "Re-emit every account as clientes.cuenta.actualizada (reason republish) so mesa, integraciones (Vijor NetOps) and notificaciones rebuild their read models" })
  republish(@CurrentUser() user: AuthUser | undefined) {
    return this.accounts.republish(user);
  }

  @Roles("admin")
  @Get("dev/outbox")
  @ApiOperation({ summary: "Dev/test only: recent clientes.usuarios.actualizados (default) or clientes.cuenta.actualizada (accountId/status/reason only) outbox rows, newest first (demo and test checks)" })
  async devOutbox(@Query(new ZodValidationPipe(devOutboxQuery)) q: z.infer<typeof devOutboxQuery>) {
    this.devOnly();
    if (q.subject !== undefined && !DEV_OUTBOX_SUBJECTS.includes(q.subject)) {
      const message = `aquí solo se consulta ${DEV_OUTBOX_SUBJECTS.join(", ")}`;
      throw new ForbiddenException({ message, errors: [{ path: "subject", code: "forbidden_field", message }] });
    }
    const rows = await this.accounts.devOutbox(q.subject !== undefined ? [q.subject] : [...DEV_OUTBOX_DEFAULT], q.limit);
    return rows.map(redactDevRow);
  }

  @Public()
  @Post("dev/fixtures/portal")
  @ApiOperation({
    summary:
      "Dev/test only: a customer account (TEST WP / TEST DEMO5 / TEST E2E prefix) with a portal user that can sign in, optionally with a simulated Microsoft 365 directory; idempotent by company",
  })
  devPortalFixture(@Body(new ZodValidationPipe(devPortalFixtureBody)) body: z.infer<typeof devPortalFixtureBody>) {
    this.devOnly();
    if (!this.fixtures) throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
    return this.fixtures.portal(body);
  }

  /** C8: dev simulators answer 403 dev_only unless ENV_NAME is dev|test. */
  private devOnly(): void {
    if (this.env.ENV_NAME !== "dev" && this.env.ENV_NAME !== "test") {
      throw new ForbiddenException({ message: "solo en desarrollo", errors: [{ path: "", code: "dev_only", message: "solo en desarrollo" }] });
    }
  }
}
