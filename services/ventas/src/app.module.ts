import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { ServiceExtrasModule, ServiceKitModule, loadEnv, pdfEnvSchema, storageEnvSchema } from "@vijor/service-kit";
import { z } from "zod";

import { CatalogRmService } from "./application/catalog-rm.service.js";
import { ContractsService } from "./application/contracts.service.js";
import { DiagnosticsService } from "./application/diagnostics.service.js";
import { LeadsService } from "./application/leads.service.js";
import { PipelineService } from "./application/pipeline.service.js";
import { PresetsService } from "./application/presets.service.js";
import { ProposalsService } from "./application/proposals.service.js";
import { ProspectingService } from "./application/prospecting.service.js";
import { QuotesService } from "./application/quotes.service.js";
import { RemindersService } from "./application/reminders.service.js";
import { ServerScansService } from "./application/server-scans.service.js";
import { ServiceCatalogRmService } from "./application/service-catalog-rm.service.js";
import { ServiceContractHooks } from "./application/service-contract-hooks.js";
import { ServiceProposalsService } from "./application/service-proposals.service.js";
import { CatalogoConsumer } from "./events/catalogo.consumer.js";
import { PipelineConsumer } from "./events/clientes.consumer.js";
import { MesaConsumer } from "./events/mesa.consumer.js";
import { ServiciosConsumer } from "./events/servicios.consumer.js";
import { DiagnosticsController } from "./http/diagnostics.controller.js";
import { PresetsController } from "./http/presets.controller.js";
import { ProspectingController } from "./http/prospecting.controller.js";
import { PublicController } from "./http/public.controller.js";
import { SalesController } from "./http/sales.controller.js";
import { ServerScansController } from "./http/server-scans.controller.js";
import { ServiceProposalsController } from "./http/service-proposals.controller.js";
import { SiteLeadsController } from "./http/site-leads.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { TurnstileService } from "./infrastructure/turnstile.js";

/** A1 (D35): Express "trust proxy" for ventas (main.ts and the integration tests bootstrap with it). */
export const VENTAS_TRUST_PROXY = "loopback, linklocal, uniquelocal";

export const env = loadEnv({
  TURNSTILE_SECRET: z.string().min(1).optional(),
  /** Phase 13: shared secret with the public site's Worker (POST /site/leads, HMAC). Unset = the route answers 503. */
  SITE_LEADS_HMAC_SECRET: z.string().min(32).optional(),
  /** Phase O3: shared with the self-diagnosis Worker (POST /site/diagnosticos, HMAC). Unset = the route answers 503. */
  SITE_DIAG_HMAC_SECRET: z.string().min(32).optional(),
  /** Phase O3: signs the self-diagnosis links the vendedora and the agent send; never leaves ventas. */
  DIAG_LINK_SECRET: z.string().min(32).optional(),
  DIAGNOSTIC_URL: z.string().url().default("https://vijornetworks.com/autodiagnostico"),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(10),
  /** Where the public quote/contract pages live (apps/web). */
  PUBLIC_SITE_URL: z.string().url().default("http://localhost:3100"),
  /** A1 (D19): OTP channels allowed to sign (comma list). "whatsapp" = the signer's phone is verified. An admin may still allow e-mail for one contract. */
  SIGN_OTP_CHANNELS: z
    .string()
    .default("whatsapp")
    .transform((s) => new Set(s.split(",").map((x) => x.trim()).filter(Boolean)))
    .refine((set) => set.size > 0 && [...set].every((x) => x === "whatsapp" || x === "email"), "SIGN_OTP_CHANNELS: whatsapp and/or email"),
  /** A1 (D10): an extra visit must be accepted this many minutes before its start (never less than 60 minutes after the quote is sent). [OWNER] */
  EXTRA_VISIT_ACCEPT_LEAD_MIN: z.coerce.number().int().min(0).max(1440).default(120),
  /** A4 (Phase 9): who receives the "Comprar gateway" and "Agendar instalación" tasks (default: the approver or the lead owner). */
  SERVICES_ADMIN_OWNER_ID: z.string().min(1).optional(),
  SERVICES_ADMIN_OWNER_NAME: z.string().min(1).optional(),
  /** A4: time promises stay OFF until the owner turns them on ("true"). */
  FEATURE_ASISTENTE_WHATSAPP_24_7: z.enum(["true", "false"]).default("false"),
  FEATURE_REPORTE_MENSUAL_AUTOMATICO: z.enum(["true", "false"]).default("false"),
  FEATURE_SERVIDORES_TIEMPOS: z.enum(["true", "false"]).default("false"),
  ...storageEnvSchema,
  ...pdfEnvSchema,
});
if (!env.TURNSTILE_SECRET && env.ENV_NAME !== "dev" && env.ENV_NAME !== "test") {
  throw new Error("TURNSTILE_SECRET is required outside dev/test (public forms)");
}

@Module({
  imports: [
    ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) }),
    ServiceExtrasModule.with({ storage: true, pdf: true }),
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: env.THROTTLE_LIMIT }] }),
  ],
  controllers: [PublicController, SiteLeadsController, SalesController, PresetsController, ProspectingController, ServiceProposalsController, DiagnosticsController, ServerScansController],
  providers: [LeadsService, ProspectingService, ProposalsService, PipelineService, PresetsService, CatalogRmService, QuotesService, ContractsService, TurnstileService, MesaConsumer, CatalogoConsumer, PipelineConsumer, ServiceCatalogRmService, ServiceContractHooks, ServiceProposalsService, ServiciosConsumer, DiagnosticsService, RemindersService, ServerScansService],
})
export class AppModule {}
